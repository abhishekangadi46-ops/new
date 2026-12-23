(() => {
  'use strict';

  const ASPECT_SIZES = {
    '9:16': { width: 720, height: 1280 },
    '16:9': { width: 1280, height: 720 },
    '1:1': { width: 1080, height: 1080 },
  };

  const STORAGE_KEY = 'clipforge_project_v1';
  const CROSSFADE_SEC = 0.4;

  const createDefaultScene = (overrides = {}) => ({
    id: crypto.randomUUID ? crypto.randomUUID() : `sc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    duration: 3,
    bgType: 'gradient',
    bgColor1: '#1e1b4b',
    gradStart: '#0f172a',
    gradEnd: '#6d28d9',
    mediaName: '',
    title: 'New Scene',
    subtitle: 'Edit text & style on the right',
    textColor: '#ffffff',
    fontSize: 64,
    textPos: 'center',
    anim: 'slideUp',
    transition: 'crossfade',
    ...overrides,
  });

  const defaultProject = () => ({
    title: 'My Video Project',
    aspectRatio: '9:16',
    scenes: [
      createDefaultScene({
        title: 'Create Videos Fast',
        subtitle: 'Design scenes, animate text, and export in your browser.',
        gradStart: '#0f172a',
        gradEnd: '#7c3aed',
        duration: 3,
      }),
      createDefaultScene({
        title: 'Custom Backgrounds',
        subtitle: 'Use gradients, solid colors, images, or video clips.',
        gradStart: '#1e293b',
        gradEnd: '#2563eb',
        anim: 'zoomIn',
        duration: 3,
      }),
      createDefaultScene({
        title: 'Ready to Share',
        subtitle: 'Export directly to video with your audio track.',
        gradStart: '#111827',
        gradEnd: '#059669',
        anim: 'fadeIn',
        transition: 'cut',
        duration: 3,
      }),
    ],
  });

  // Runtime state (media elements & decoded audio stay in memory)
  const mediaCache = new Map(); // sceneId -> { type: 'image'|'video', el }
  let audioBuffer = null;
  let audioFileName = '';
  let audioVolume = 0.8;

  let project = loadSavedProject();
  let selectedSceneId = project.scenes[0]?.id || null;
  let isPlaying = false;
  let isExporting = false;
  let currentTime = 0;
  let lastFrameTs = 0;
  let rafId = null;

  // Web Audio playback nodes
  let audioCtx = null;
  let activeAudioSource = null;
  let activeGainNode = null;

  // DOM refs
  const canvas = document.getElementById('previewCanvas');
  const ctx = canvas.getContext('2d');
  const projectTitleInput = document.getElementById('projectTitle');
  const aspectRatioSelect = document.getElementById('aspectRatio');
  const sceneListEl = document.getElementById('sceneList');
  const timelineTrackEl = document.getElementById('timelineTrack');
  const btnAddScene = document.getElementById('btnAddScene');
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnStop = document.getElementById('btnStop');
  const seekBar = document.getElementById('seekBar');
  const timeDisplay = document.getElementById('timeDisplay');
  const btnExportVideo = document.getElementById('btnExportVideo');
  const exportOverlay = document.getElementById('exportOverlay');
  const exportProgressBar = document.getElementById('exportProgressBar');
  const exportStatusText = document.getElementById('exportStatusText');
  const btnExportJson = document.getElementById('btnExportJson');
  const btnImportJson = document.getElementById('btnImportJson');
  const jsonFileInput = document.getElementById('jsonFileInput');

  // Audio DOM refs
  const audioFileInput = document.getElementById('audioFileInput');
  const audioFileNameEl = document.getElementById('audioFileName');
  const audioVolumeInput = document.getElementById('audioVolume');
  const btnClearAudio = document.getElementById('btnClearAudio');

  // Inspector DOM refs
  const fields = {
    duration: document.getElementById('sceneDuration'),
    bgType: document.getElementById('sceneBgType'),
    bgColor1: document.getElementById('sceneBgColor1'),
    gradStart: document.getElementById('sceneGradStart'),
    gradEnd: document.getElementById('sceneGradEnd'),
    mediaInput: document.getElementById('sceneMediaInput'),
    mediaName: document.getElementById('sceneMediaName'),
    title: document.getElementById('sceneTitle'),
    subtitle: document.getElementById('sceneSubtitle'),
    textColor: document.getElementById('sceneTextColor'),
    fontSize: document.getElementById('sceneFontSize'),
    textPos: document.getElementById('sceneTextPos'),
    anim: document.getElementById('sceneAnim'),
    transition: document.getElementById('sceneTransition'),
    bgSolidControls: document.getElementById('bgSolidControls'),
    bgGradientControls: document.getElementById('bgGradientControls'),
    bgMediaControls: document.getElementById('bgMediaControls'),
  };

  function loadSavedProject() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore storage errors
    }
    return defaultProject();
  }

  function saveProject() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // Ignore quota errors
    }
  }

  function getTotalDuration() {
    return project.scenes.reduce((sum, s) => sum + Math.max(0.5, Number(s.duration) || 3), 0);
  }

  function getSelectedScene() {
    return project.scenes.find((s) => s.id === selectedSceneId) || project.scenes[0];
  }

  function formatTime(sec) {
    const clamped = Math.max(0, sec);
    const mins = Math.floor(clamped / 60);
    const rem = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
  }

  function applyCanvasResolution() {
    const size = ASPECT_SIZES[project.aspectRatio] || ASPECT_SIZES['9:16'];
    canvas.width = size.width;
    canvas.height = size.height;
  }

  function getSceneAtTime(t) {
    let elapsed = 0;
    for (let i = 0; i < project.scenes.length; i++) {
      const scene = project.scenes[i];
      const dur = Math.max(0.5, Number(scene.duration) || 3);
      if (t < elapsed + dur || i === project.scenes.length - 1) {
        return {
          index: i,
          scene,
          localTime: Math.max(0, t - elapsed),
          duration: dur,
          nextScene: project.scenes[i + 1] || null,
        };
      }
      elapsed += dur;
    }
    return null;
  }

  function drawCoverMedia(el, w, h) {
    const srcW = el.videoWidth || el.naturalWidth || w;
    const srcH = el.videoHeight || el.naturalHeight || h;
    if (!srcW || !srcH) return;
    const scale = Math.max(w / srcW, h / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const dx = (w - drawW) / 2;
    const dy = (h - drawH) / 2;
    ctx.drawImage(el, dx, dy, drawW, drawH);
  }

  function wrapLines(text, maxWidth) {
    if (!text) return [];
    const words = text.split(/\s+/);
    const lines = [];
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function renderScene(scene, localTime, alpha = 1) {
    const { width: w, height: h } = canvas;
    ctx.save();
    ctx.globalAlpha = alpha;

    // 1. Background
    if (scene.bgType === 'solid') {
      ctx.fillStyle = scene.bgColor1 || '#1e1b4b';
      ctx.fillRect(0, 0, w, h);
    } else if (scene.bgType === 'image' || scene.bgType === 'video') {
      const cached = mediaCache.get(scene.id);
      if (cached && cached.el) {
        if (cached.type === 'video' && cached.el.readyState >= 2) {
          const targetT = localTime % (cached.el.duration || 1);
          if (Math.abs(cached.el.currentTime - targetT) > 0.12) {
            cached.el.currentTime = targetT;
          }
        }
        drawCoverMedia(cached.el, w, h);
        // Subtle dark scrim for text contrast
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, w, h);
      }
    } else {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, scene.gradStart || '#0f172a');
      grad.addColorStop(1, scene.gradEnd || '#6d28d9');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Text animation progress (0 -> 1 over first 0.6s)
    const animDur = 0.6;
    const p = Math.min(1, Math.max(0, localTime / animDur));
    const ease = 1 - Math.pow(1 - p, 3);

    let textAlpha = alpha;
    let offsetY = 0;
    let scale = 1;

    if (scene.anim === 'fadeIn') {
      textAlpha *= ease;
    } else if (scene.anim === 'slideUp') {
      textAlpha *= ease;
      offsetY = (1 - ease) * 48;
    } else if (scene.anim === 'zoomIn') {
      textAlpha *= ease;
      scale = 0.85 + 0.15 * ease;
    }

    // 3. Draw Text
    ctx.globalAlpha = textAlpha;
    ctx.fillStyle = scene.textColor || '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;

    const baseSize = Number(scene.fontSize) || 64;
    const maxTextWidth = w * 0.84;

    ctx.font = `800 ${baseSize}px Inter, system-ui, sans-serif`;
    const titleLines = wrapLines(scene.title || '', maxTextWidth);

    const subSize = Math.max(20, Math.round(baseSize * 0.48));
    ctx.font = `500 ${subSize}px Inter, system-ui, sans-serif`;
    const subLines = wrapLines(scene.subtitle || '', maxTextWidth);

    const titleLineH = baseSize * 1.18;
    const subLineH = subSize * 1.35;
    const gap = titleLines.length && subLines.length ? baseSize * 0.35 : 0;
    const totalBlockH = titleLines.length * titleLineH + gap + subLines.length * subLineH;

    let anchorY = h * 0.5;
    if (scene.textPos === 'top') anchorY = h * 0.22 + totalBlockH / 2;
    if (scene.textPos === 'bottom') anchorY = h * 0.78 - totalBlockH / 2;

    ctx.translate(w / 2, anchorY + offsetY);
    ctx.scale(scale, scale);

    let y = -totalBlockH / 2 + titleLineH / 2;
    ctx.font = `800 ${baseSize}px Inter, system-ui, sans-serif`;
    for (const line of titleLines) {
      ctx.fillText(line, 0, y);
      y += titleLineH;
    }

    if (gap) y += gap - titleLineH / 2 + subLineH / 2;
    else if (!titleLines.length) y = -totalBlockH / 2 + subLineH / 2;

    ctx.font = `500 ${subSize}px Inter, system-ui, sans-serif`;
    for (const line of subLines) {
      ctx.fillText(line, 0, y);
      y += subLineH;
    }

    ctx.restore();
  }

  function renderFrame(t) {
    const info = getSceneAtTime(t);
    if (!info) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const remaining = info.duration - info.localTime;

    if (
      info.scene.transition === 'crossfade' &&
      info.nextScene &&
      remaining < CROSSFADE_SEC
    ) {
      const fadeOut = Math.max(0, remaining / CROSSFADE_SEC);
      renderScene(info.scene, info.localTime, 1);
      renderScene(info.nextScene, 0, 1 - fadeOut);
    } else {
      renderScene(info.scene, info.localTime, 1);
    }
  }

  function updateTransportUI() {
    const total = getTotalDuration();
    timeDisplay.textContent = `${formatTime(currentTime)} / ${formatTime(total)}`;
    seekBar.max = total;
    seekBar.value = currentTime;
    btnPlayPause.textContent = isPlaying ? '⏸' : '▶';
  }

  function renderSceneList() {
    sceneListEl.innerHTML = '';
    timelineTrackEl.innerHTML = '';

    project.scenes.forEach((scene, idx) => {
      const isActive = scene.id === selectedSceneId;

      // Left sidebar item
      const item = document.createElement('div');
      item.className = `scene-item${isActive ? ' active' : ''}`;
      item.innerHTML = `
        <div class="scene-meta">
          <div class="scene-name">${idx + 1}. ${escapeHtml(scene.title || 'Untitled')}</div>
          <div class="scene-sub">${scene.duration}s · ${scene.bgType}</div>
        </div>
        <div class="scene-item-actions">
          <button class="icon-btn" data-act="up" title="Move up">↑</button>
          <button class="icon-btn" data-act="dup" title="Duplicate">⧉</button>
          <button class="icon-btn danger" data-act="del" title="Delete">✕</button>
        </div>
      `;

      item.addEventListener('click', (e) => {
        const act = e.target.closest('button')?.dataset.act;
        if (act === 'up' && idx > 0) {
          [project.scenes[idx - 1], project.scenes[idx]] = [project.scenes[idx], project.scenes[idx - 1]];
          saveProject();
          renderSceneList();
          return;
        }
        if (act === 'dup') {
          const copy = { ...scene, id: createDefaultScene().id };
          project.scenes.splice(idx + 1, 0, copy);
          selectedSceneId = copy.id;
          saveProject();
          refreshAll();
          return;
        }
        if (act === 'del') {
          if (project.scenes.length <= 1) return;
          project.scenes.splice(idx, 1);
          mediaCache.delete(scene.id);
          if (selectedSceneId === scene.id) {
            selectedSceneId = project.scenes[Math.max(0, idx - 1)].id;
          }
          saveProject();
          refreshAll();
          return;
        }
        selectScene(scene.id);
      });

      sceneListEl.appendChild(item);

      // Bottom timeline clip
      const clip = document.createElement('div');
      clip.className = `timeline-clip${isActive ? ' active' : ''}`;
      clip.style.width = `${Math.max(90, scene.duration * 36)}px`;
      clip.style.background =
        scene.bgType === 'solid'
          ? scene.bgColor1
          : `linear-gradient(135deg, ${scene.gradStart}, ${scene.gradEnd})`;
      clip.innerHTML = `
        <span class="timeline-clip-title">${idx + 1}. ${escapeHtml(scene.title || 'Scene')}</span>
        <span class="timeline-clip-dur">${scene.duration}s</span>
      `;
      clip.addEventListener('click', () => {
        selectScene(scene.id);
        // Jump playhead to start of this scene
        currentTime = project.scenes
          .slice(0, idx)
          .reduce((acc, s) => acc + Math.max(0.5, Number(s.duration) || 3), 0);
        renderFrame(currentTime);
        updateTransportUI();
      });
      timelineTrackEl.appendChild(clip);
    });
  }

  function syncInspector() {
    const scene = getSelectedScene();
    if (!scene) return;

    fields.duration.value = scene.duration;
    fields.bgType.value = scene.bgType;
    fields.bgColor1.value = scene.bgColor1 || '#1e1b4b';
    fields.gradStart.value = scene.gradStart || '#0f172a';
    fields.gradEnd.value = scene.gradEnd || '#6d28d9';
    fields.mediaName.textContent = scene.mediaName || 'No media selected';
    fields.title.value = scene.title || '';
    fields.subtitle.value = scene.subtitle || '';
    fields.textColor.value = scene.textColor || '#ffffff';
    fields.fontSize.value = scene.fontSize || 64;
    fields.textPos.value = scene.textPos || 'center';
    fields.anim.value = scene.anim || 'slideUp';
    fields.transition.value = scene.transition || 'crossfade';

    fields.bgSolidControls.hidden = scene.bgType !== 'solid';
    fields.bgGradientControls.hidden = scene.bgType !== 'gradient';
    fields.bgMediaControls.hidden = scene.bgType !== 'image' && scene.bgType !== 'video';
  }

  function selectScene(id) {
    selectedSceneId = id;
    renderSceneList();
    syncInspector();
  }

  function refreshAll() {
    projectTitleInput.value = project.title || 'My Video Project';
    aspectRatioSelect.value = project.aspectRatio || '9:16';
    applyCanvasResolution();
    renderSceneList();
    syncInspector();
    renderFrame(currentTime);
    updateTransportUI();
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  // Audio playback helpers
  function stopAudioPlayback() {
    if (activeAudioSource) {
      try { activeAudioSource.stop(); } catch {}
      activeAudioSource.disconnect();
      activeAudioSource = null;
    }
  }

  function startAudioPlayback(offsetSec, destinationNode = null) {
    stopAudioPlayback();
    if (!audioBuffer) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = true;

    const gain = audioCtx.createGain();
    gain.gain.value = audioVolume;

    source.connect(gain);
    gain.connect(destinationNode || audioCtx.destination);
    source.start(0, offsetSec % audioBuffer.duration);

    activeAudioSource = source;
    activeGainNode = gain;
  }

  function play() {
    if (isPlaying || isExporting) return;
    const total = getTotalDuration();
    if (currentTime >= total) currentTime = 0;
    isPlaying = true;
    lastFrameTs = performance.now();
    startAudioPlayback(currentTime);
    updateTransportUI();
    rafId = requestAnimationFrame(tick);
  }

  function pause() {
    isPlaying = false;
    if (rafId) cancelAnimationFrame(rafId);
    stopAudioPlayback();
    updateTransportUI();
  }

  function stop() {
    pause();
    currentTime = 0;
    renderFrame(0);
    updateTransportUI();
  }

  function tick(now) {
    if (!isPlaying) return;
    const dt = (now - lastFrameTs) / 1000;
    lastFrameTs = now;
    currentTime += dt;
    const total = getTotalDuration();
    if (currentTime >= total) {
      currentTime = total;
      renderFrame(currentTime);
      pause();
      return;
    }
    renderFrame(currentTime);
    updateTransportUI();
    rafId = requestAnimationFrame(tick);
  }

  // Video Export via MediaRecorder
  async function exportVideo() {
    if (isExporting) return;
    pause();
    isExporting = true;
    exportOverlay.hidden = false;
    exportProgressBar.style.width = '0%';
    exportStatusText.textContent = '0%';

    const total = getTotalDuration();
    const stream = canvas.captureStream(30);

    if (audioBuffer) {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const dest = audioCtx.createMediaStreamDestination();
      startAudioPlayback(0, dest);
      dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start(100);
    const startPerf = performance.now();

    await new Promise((resolve) => {
      function step(now) {
        const elapsed = (now - startPerf) / 1000;
        const t = Math.min(total, elapsed);
        renderFrame(t);
        const pct = Math.min(100, Math.round((t / total) * 100));
        exportProgressBar.style.width = `${pct}%`;
        exportStatusText.textContent = `${pct}%`;
        if (elapsed < total) {
          requestAnimationFrame(step);
        } else {
          resolve();
        }
      }
      requestAnimationFrame(step);
    });

    stopAudioPlayback();
    recorder.stop();
    await donePromise;

    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project.title || 'video').replace(/[^a-z0-9_-]/gi, '_')}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    exportOverlay.hidden = true;
    isExporting = false;
    renderFrame(currentTime);
  }

  // Event bindings
  projectTitleInput.addEventListener('input', () => {
    project.title = projectTitleInput.value;
    saveProject();
  });

  aspectRatioSelect.addEventListener('change', () => {
    project.aspectRatio = aspectRatioSelect.value;
    applyCanvasResolution();
    renderFrame(currentTime);
    saveProject();
  });

  btnAddScene.addEventListener('click', () => {
    const sc = createDefaultScene({ title: `Scene ${project.scenes.length + 1}` });
    project.scenes.push(sc);
    selectedSceneId = sc.id;
    saveProject();
    refreshAll();
  });

  btnPlayPause.addEventListener('click', () => (isPlaying ? pause() : play()));
  btnStop.addEventListener('click', stop);

  seekBar.addEventListener('input', () => {
    currentTime = Number(seekBar.value) || 0;
    renderFrame(currentTime);
    updateTransportUI();
    if (isPlaying) startAudioPlayback(currentTime);
  });

  btnExportVideo.addEventListener('click', exportVideo);

  // Inspector bindings
  const bindSceneField = (el, prop, transform = (v) => v, onAfter) => {
    el.addEventListener('input', () => {
      const sc = getSelectedScene();
      if (!sc) return;
      sc[prop] = transform(el.value);
      saveProject();
      renderSceneList();
      renderFrame(currentTime);
      updateTransportUI();
      if (onAfter) onAfter();
    });
  };

  bindSceneField(fields.duration, 'duration', (v) => Math.max(0.5, Number(v) || 1));
  bindSceneField(fields.bgType, 'bgType', (v) => v, syncInspector);
  bindSceneField(fields.bgColor1, 'bgColor1');
  bindSceneField(fields.gradStart, 'gradStart');
  bindSceneField(fields.gradEnd, 'gradEnd');
  bindSceneField(fields.title, 'title');
  bindSceneField(fields.subtitle, 'subtitle');
  bindSceneField(fields.textColor, 'textColor');
  bindSceneField(fields.fontSize, 'fontSize', (v) => Math.max(16, Number(v) || 64));
  bindSceneField(fields.textPos, 'textPos');
  bindSceneField(fields.anim, 'anim');
  bindSceneField(fields.transition, 'transition');

  fields.mediaInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    const sc = getSelectedScene();
    if (!file || !sc) return;

    const url = URL.createObjectURL(file);
    sc.mediaName = file.name;
    if (file.type.startsWith('video/')) {
      sc.bgType = 'video';
      const vid = document.createElement('video');
      vid.src = url;
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.addEventListener('loadeddata', () => renderFrame(currentTime));
      mediaCache.set(sc.id, { type: 'video', el: vid });
    } else {
      sc.bgType = 'image';
      const img = new Image();
      img.onload = () => renderFrame(currentTime);
      img.src = url;
      mediaCache.set(sc.id, { type: 'image', el: img });
    }
    saveProject();
    refreshAll();
  });

  // Audio upload
  audioFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await file.arrayBuffer();
    audioBuffer = await audioCtx.decodeAudioData(buf);
    audioFileName = file.name;
    audioFileNameEl.textContent = audioFileName;
    btnClearAudio.style.display = 'inline-block';
  });

  audioVolumeInput.addEventListener('input', () => {
    audioVolume = Number(audioVolumeInput.value);
    if (activeGainNode) activeGainNode.gain.value = audioVolume;
  });

  btnClearAudio.addEventListener('click', () => {
    stopAudioPlayback();
    audioBuffer = null;
    audioFileName = '';
    audioFileNameEl.textContent = 'No audio selected';
    btnClearAudio.style.display = 'none';
    audioFileInput.value = '';
  });

  // JSON Save / Load
  btnExportJson.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project.title || 'project').replace(/[^a-z0-9_-]/gi, '_')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });

  btnImportJson.addEventListener('click', () => jsonFileInput.click());
  jsonFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        project = parsed;
        selectedSceneId = project.scenes[0].id;
        currentTime = 0;
        saveProject();
        refreshAll();
      }
    } catch {
      alert('Invalid project JSON file.');
    }
  });

  // Init
  refreshAll();
})();
