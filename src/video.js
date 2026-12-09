import { AI_MAX_BYTES, isVideo, sourceFileType } from './ai.js';

export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 180;
export function compressionPlan(duration, width, height, budget) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_VIDEO_SECONDS)
    throw Error('自動圧縮は3分までです。写真アプリで必要な部分に切り出してください');
  if (!(width > 0 && height > 0)) throw Error('動画の映像を読み込めません');
  const audioBitsPerSecond = 64000;
  const videoBitsPerSecond = Math.min(1800000, Math.floor(budget * 8 * 0.78 / duration) - audioBitsPerSecond);
  if (videoBitsPerSecond < 140000)
    throw Error('画質を保ったまま圧縮できません。動画を短くするか、他の添付を減らしてください');
  const scale = Math.min(1, 960 / Math.max(width, height));
  return {width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2),
    videoBitsPerSecond, audioBitsPerSecond};
}
export function attachmentBudgets(files) {
  if (files.length > 4) throw Error('解析する資料は4点までです');
  const videos = files.filter(f => isVideo(sourceFileType(f)));
  if (videos.some(f => f.size > MAX_VIDEO_BYTES)) throw Error('元動画は1本250MBまでです。必要な部分に切り出してください');
  if (files.reduce((n, f) => n + f.size, 0) <= AI_MAX_BYTES) return files.map(f => f.size);
  const otherBytes = files.filter(f => !isVideo(sourceFileType(f))).reduce((n, f) => n + f.size, 0);
  const budget = Math.floor((AI_MAX_BYTES - otherBytes) / videos.length);
  if (!videos.length || budget < 256 * 1024) throw Error('画像・PDFの容量を減らして、動画の圧縮容量を確保してください');
  return files.map(f => isVideo(sourceFileType(f)) ? budget : f.size);
}
function aborted(signal) { if (signal?.aborted) throw Error('圧縮を中止しました'); }
function event(target, name, signal, timeout = 15000) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {clearTimeout(timer); target.removeEventListener(name, ok); target.removeEventListener('error', fail); signal?.removeEventListener('abort', cancel);};
    const ok = () => {cleanup(); resolve();};
    const fail = () => {cleanup(); reject(Error('動画を再生できません。MP4で保存し直してください'));};
    const cancel = () => {cleanup(); reject(Error('圧縮を中止しました'));};
    target.addEventListener(name, ok, {once:true}); target.addEventListener('error', fail, {once:true});
    signal?.addEventListener('abort', cancel, {once:true}); timer = setTimeout(fail, timeout);
    if (signal?.aborted) cancel();
  });
}
async function compressVideo(file, budget, {signal, onProgress, host, audioContext, mimeType}) {
  const url = URL.createObjectURL(file), video = document.createElement('video'), canvas = document.createElement('canvas');
  let stream, recorder, audioSource, audioDestination, frame, timer;
  video.playsInline = true; video.preload = 'auto'; video.className = 'source-preview';
  video.setAttribute('aria-label', '圧縮中の動画'); host?.append(video);
  try {
    const ready = event(video, 'loadeddata', signal);
    video.src = url; video.load(); await ready; aborted(signal);
    const plan = compressionPlan(video.duration, video.videoWidth, video.videoHeight, budget);
    canvas.width = plan.width; canvas.height = plan.height;
    const context = canvas.getContext('2d'); context.drawImage(video, 0, 0, canvas.width, canvas.height);
    stream = canvas.captureStream(12);
    // Route the source audio into the recording, not the speakers. Never request microphone access.
    audioSource = audioContext.createMediaElementSource(video);
    audioDestination = audioContext.createMediaStreamDestination(); audioSource.connect(audioDestination);
    for (const track of audioDestination.stream.getAudioTracks()) stream.addTrack(track);
    if (audioContext.state !== 'running') throw Error('音声を含む圧縮を開始できません。画面を開いたまま、もう一度保存を押してください');
    recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond:plan.videoBitsPerSecond, audioBitsPerSecond:plan.audioBitsPerSecond});
    const chunks = []; let size = 0;
    const output = await new Promise((resolve, reject) => {
      let finished = false;
      const cleanup = () => {clearTimeout(timer); cancelAnimationFrame(frame); signal?.removeEventListener('abort', cancel); document.removeEventListener('visibilitychange', visibility); video.onended = null; video.onerror = null;};
      const fail = (message) => {if(finished)return; finished=true; cleanup(); if(recorder.state !== 'inactive') recorder.stop(); reject(Error(message));};
      const cancel = () => fail('圧縮を中止しました');
      const visibility = () => {if(document.hidden) fail('画面が閉じられたため圧縮を中止しました。画面を開いたまま再度お試しください');};
      recorder.ondataavailable = e => {if(finished || !e.data.size)return; size += e.data.size; if(size > budget) fail('端末の圧縮結果が容量上限を超えました。動画を短くしてお試しください'); else chunks.push(e.data);};
      recorder.onerror = () => fail('動画を圧縮できませんでした。元動画は変更していません');
      recorder.onstop = () => {if(finished)return; finished=true; cleanup(); if(!size) reject(Error('圧縮した動画が空でした')); else resolve(new Blob(chunks, {type:'video/mp4'}));};
      video.onerror = () => fail('圧縮中に動画の読み込みが止まりました');
      video.onended = () => {if(recorder.state !== 'inactive') recorder.stop();};
      signal?.addEventListener('abort', cancel, {once:true}); document.addEventListener('visibilitychange', visibility);
      timer = setTimeout(() => fail('動画の圧縮が時間内に終わりませんでした。短くしてお試しください'), (video.duration * 1.5 + 30) * 1000);
      const draw = () => {if(finished)return; context.drawImage(video, 0, 0, canvas.width, canvas.height); onProgress(Math.min(99, Math.floor(video.currentTime / video.duration * 100))); frame = requestAnimationFrame(draw);};
      try {aborted(signal); if(document.hidden){visibility();return;} recorder.start(500); draw(); video.play().catch(() => fail('動画の再生を開始できません。もう一度保存を押してください'));} catch {fail('この端末では動画圧縮を開始できません');}
    });
    aborted(signal);
    if (output.size > budget) throw Error('圧縮後の容量が上限を超えました');
    onProgress(100);
    return new File([output], file.name.replace(/\.[^.]+$/, '') + '-compressed.mp4', {type:'video/mp4'});
  } finally {
    clearTimeout(timer); cancelAnimationFrame(frame); video.pause();
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    stream?.getTracks().forEach(t => t.stop()); audioDestination?.stream.getTracks().forEach(t => t.stop());
    audioSource?.disconnect(); video.removeAttribute('src'); video.load(); video.remove(); URL.revokeObjectURL(url);
  }
}
export async function prepareAttachments(files, {signal, onProgress = () => {}, host} = {}) {
  const budgets = attachmentBudgets(files);
  if (files.every((f, i) => f.size <= budgets[i])) return files;
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  const mimeType = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'].find(t => globalThis.MediaRecorder?.isTypeSupported(t));
  if (!mimeType || !Audio || !globalThis.HTMLCanvasElement?.prototype.captureStream)
    throw Error('このブラウザは自動圧縮に対応していません。新しいSafariで開くか、動画を短くしてください');
  const audioContext = new Audio(); let resumeTimer;
  try {
    // Start unlocking audio during the Save-button gesture, before loading video metadata.
    const resume = audioContext.resume();
    await Promise.race([resume, new Promise((_, reject) => {resumeTimer=setTimeout(() => reject(Error('音声処理を開始できません。もう一度保存を押してください')), 5000);})]);
    clearTimeout(resumeTimer);
    const result = [];
    for (let i = 0; i < files.length; i++) {
      aborted(signal);
      result.push(files[i].size <= budgets[i] ? files[i] : await compressVideo(files[i], budgets[i], {signal, host, audioContext, mimeType, onProgress:p => onProgress(i + 1, p)}));
    }
    if(result.reduce((n,f)=>n+f.size,0)>AI_MAX_BYTES) throw Error('圧縮後の容量が上限を超えました');
    return result;
  } finally {clearTimeout(resumeTimer); await audioContext.close();}
}
