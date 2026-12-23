(function(){
  'use strict';
  var path=location.pathname.split('/').pop()||'index.html';
  var active=path==='menu.html'?'menu':path==='lunch.html'?'lunch':path==='course.html'?'course':'home';
  var items=[
    {id:'home',href:'index.html',icon:'⌂',ja:'ホーム',zh:'首页',en:'Home'},
    {id:'menu',href:'menu.html',icon:'菜',ja:'お品書き',zh:'菜单',en:'Menu'},
    {id:'lunch',href:'lunch.html',icon:'昼',ja:'ランチ',zh:'午餐',en:'Lunch'},
    {id:'course',href:'course.html',icon:'宴',ja:'コース',zh:'套餐',en:'Courses'},
    {id:'reserve',href:'index.html#reservation-actions',icon:'☎',ja:'ご予約',zh:'预约',en:'Reserve'}
  ];
  var nav=document.createElement('nav');
  nav.className='mobile-app-nav';
  nav.setAttribute('aria-label','Mobile navigation');
  nav.innerHTML=items.map(function(x){
    var current=x.id===active?' aria-current="page"':'';
    return '<a href="'+x.href+'"'+current+'><span class="nav-icon" aria-hidden="true">'+x.icon+'</span><span data-ja="'+x.ja+'" data-zh="'+x.zh+'" data-en="'+x.en+'">'+x.ja+'</span></a>';
  }).join('');
  document.body.appendChild(nav);
  // Show a restrained offline notice; never imply that reservations or orders were submitted.
  var offlineNotice=document.createElement('div');
  offlineNotice.className='mobile-offline-notice';
  offlineNotice.setAttribute('role','status');
  offlineNotice.setAttribute('aria-live','polite');
  offlineNotice.hidden=true;
  offlineNotice.innerHTML='<span data-ja="オフラインです。表示内容は最新でない場合があります。" data-zh="当前处于离线状态，页面内容可能不是最新版本。" data-en="You are offline. The information shown may not be up to date.">オフラインです。表示内容は最新でない場合があります。</span>';
  document.body.appendChild(offlineNotice);
  function syncOfflineNotice(){
    offlineNotice.hidden=!!navigator.onLine;
    var label=offlineNotice.querySelector('[data-ja]');
    var lang=document.documentElement.lang||'ja';
    if(label){var value=label.getAttribute('data-'+lang)||label.getAttribute('data-ja');if(value)label.textContent=value;}
  }
  window.addEventListener('offline',syncOfflineNotice);
  window.addEventListener('online',syncOfflineNotice);
  function syncLanguage(){
    var lang=document.documentElement.lang||'ja';
    syncOfflineNotice();
    nav.querySelectorAll('[data-ja]').forEach(function(el){
      var val=el.getAttribute('data-'+lang)||el.getAttribute('data-ja');
      if(val)el.textContent=val;
    });
  }
  syncLanguage();
  syncOfflineNotice();
  document.querySelectorAll('.lang button,[data-lang]').forEach(function(btn){
    btn.addEventListener('click',function(){setTimeout(syncLanguage,0);setTimeout(syncLanguage,100);});
  });
  var observer=new MutationObserver(syncLanguage);
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  if('serviceWorker' in navigator && location.protocol.indexOf('http')===0){
    window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){});});
  }
})();