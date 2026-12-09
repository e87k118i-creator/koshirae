const button = document.querySelector('#update');
const status = document.querySelector('#status');
const open = document.querySelector('#open');
button.addEventListener('click', async () => {
  button.disabled = true; open.hidden = true;
  status.textContent = '最新版を取得しています。画面を開いたままお待ちください…';
  try {
    if (!('serviceWorker' in navigator)) throw Error('Safariでこのページを開いてください');
    const scope = new URL('./', location.href);
    // Register only this app's exact scope. Do not clear data, sessions or other app caches.
    const script = new URL('sw.js', scope); script.searchParams.set('refresh', Date.now());
    const registration = await navigator.serviceWorker.register(script.href, {scope:scope.href, updateViaCache:'none'});
    if (registration.scope !== scope.href) throw Error('更新するアプリを確認できません');
    const worker = registration.installing || registration.waiting || registration.active;
    if (!worker || worker.scriptURL !== script.href) throw Error('最新版を取得できませんでした');
    if (worker.state !== 'activated') await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {cleanup(); reject(Error('更新に時間がかかっています。通信状態を確認して、もう一度お試しください'));}, 45000);
      const cleanup = () => {clearTimeout(timer); worker.removeEventListener('statechange', changed);};
      const changed = () => {
        if(worker.state === 'activated'){cleanup(); resolve();}
        else if(worker.state === 'redundant'){cleanup(); reject(Error('更新ファイルを取得できませんでした。通信状態を確認してお試しください'));}
      };
      worker.addEventListener('statechange', changed); changed();
    });
    status.textContent = '更新が完了しました。下のリンクからこしらえを開いてください。';
    open.hidden = false;
  } catch (error) {status.textContent = error.message;}
  finally {button.disabled = false;}
});
