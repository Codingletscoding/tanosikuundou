(() => {
  'use strict';
  let dictionary, pattern;
  const protectedNames = new Set(['\u95dc\u8056\u91cc\u6d3b\u52d5\u4e2d\u5fc3','\u6c38\u5eb7\u5609\u4e16','\u4ec1\u5fb7\u7fbd\u6f6e','\u5357\u5340\u7fbd\u6f6e','\u81ea\u7406\u5834\u5730(\u9700\u79c1\u8a0a\u78ba\u8a8d)']);
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let language = 'zh-TW';
  const prepareJapanese = () => {
    if (pattern) return;
    dictionary = window.BadmintonJapanese;
    const keys = Object.keys(dictionary).filter(key => key.length > 1).sort((a,b) => b.length-a.length);
    pattern = new RegExp(keys.map(escape).join('|'), 'g');
  };
  let protectedPattern = null;
  const rebuildProtected = () => { protectedPattern = new RegExp([...protectedNames].filter(Boolean).sort((a,b)=>b.length-a.length).map(escape).join('|'), 'g'); };
  const remember = value => {
    let changed = false;
    const add = name => { if (typeof name === 'string' && name && !protectedNames.has(name)) { protectedNames.add(name); changed = true; } };
    const visit = data => {
      if (!data || typeof data !== 'object') return;
      if (Array.isArray(data)) { data.forEach(visit); return; }
      for (const [key, item] of Object.entries(data)) {
        if (key === 'nickname') add(typeof item === 'string' ? item.trim() : item);
        if (key === 'name' || key === 'displayName' || key === 'teachingCoachName') add(typeof item === 'string' ? item.split(' [')[0] : item);
        if (['location','makeupLocation','selectedLoc'].includes(key) && typeof item === 'string') item.replace(/^coach_loc:/,'').split(',').forEach(add);
        if (item && typeof item === 'object') visit(item);
      }
    };
    visit(value); if (changed) protectedPattern = null;
  };
  const replace = text => {
    if (Object.hasOwn(dictionary, text)) return dictionary[text];
    const trimmed = text.trim();
    const normalized = trimmed.replace(/\s+/g,' ');
    if (Object.hasOwn(dictionary, normalized)) return text.slice(0,text.indexOf(trimmed)) + dictionary[normalized] + text.slice(text.indexOf(trimmed)+trimmed.length);
    return text.replace(pattern, match => dictionary[match]);
  };
  const translate = text => {
    text = String(text);
    if (language !== 'ja') return text;
    // Keep literal names out of the replacement pass, including mixed labels/options/dialogs.
    if (!protectedPattern) rebuildProtected();
    const names = [];
    const masked = text.replace(protectedPattern, match => { names.push(match); return `\uE000${names.length-1}\uE001`; });
    return replace(masked).replace(/\uE000(\d+)\uE001/g, (_, index) => names[Number(index)]);
  };
  const textStates = new WeakMap(), attributeStates = new WeakMap();
  const readOriginal = (state, current) => state && current === state.translated ? state.original : current;
  const attributes = ['placeholder','title','alt','aria-label','data-label'];
  const selector = attributes.map(name => '[' + name + ']').join(',');
  const ignored = element => element && element.closest('script,style,textarea,[translate="no"],[data-i18n-ignore]');
  const updateText = node => {
    if (ignored(node.parentElement)) return;
    const original = readOriginal(textStates.get(node), node.nodeValue);
    const translated = translate(original);
    if (original === translated) textStates.delete(node);
    else textStates.set(node, { original, translated });
    if (node.nodeValue !== translated) node.nodeValue = translated;
  };
  const updateAttributes = element => {
    if (ignored(element)) return;
    const states = attributeStates.get(element) || {};
    for (const attr of attributes) {
      const current = element.getAttribute(attr);
      if (current === null) { delete states[attr]; continue; }
      const original = readOriginal(states[attr], current);
      const translated = translate(original);
      if (original === translated) delete states[attr];
      else states[attr] = { original, translated };
      if (current !== translated) element.setAttribute(attr, translated);
    }
    if (language === 'ja') attributeStates.set(element, states);
    else attributeStates.delete(element);
  };
  const updateTree = root => {
    if (root.nodeType === 3) return updateText(root);
    if (root.nodeType !== 1 || ignored(root)) return;
    if (root.matches(selector)) updateAttributes(root);
    for (const element of root.querySelectorAll(selector)) updateAttributes(element);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) updateText(walker.currentNode);
  };

  let observer;
  const observe = () => observer.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes
  });
  const updateChanges = records => {
    // React can insert a whole subtree and also update nodes inside it in the same commit.
    const added = new Set(), changed = new Set();
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) added.add(node);
      } else changed.add(record.target);
    }
    const covered = node => {
      for (let parent = node.parentNode; parent; parent = parent.parentNode) {
        if (added.has(parent)) return true;
      }
      return false;
    };
    observer.disconnect();
    try {
      for (const node of added) {
        if (document.body.contains(node) && !covered(node)) updateTree(node);
      }
      for (const node of changed) {
        if (added.has(node) || !document.body.contains(node) || covered(node)) continue;
        if (node.nodeType === 3) updateText(node);
        else updateAttributes(node);
      }
    } finally { observe(); }
  };
  const applyLanguage = () => {
    if (observer) observer.disconnect();
    document.documentElement.lang = language;
    document.title = translate('\u6a02\u52d5\u7fbd\u7403');
    updateTree(document.body);
    if (language === 'ja') {
      if (!observer) observer = new MutationObserver(updateChanges);
      observe();
    }
  };

  let ready = document.readyState !== 'loading';
  let status = language;
  let loading = false;
  const subscribe = listener => {
    window.addEventListener('badminton-language-change', listener);
    return () => window.removeEventListener('badminton-language-change', listener);
  };
  const notify = next => {
    status = next;
    window.dispatchEvent(new CustomEvent('badminton-language-change', { detail: language }));
  };
  const loadJapanese = () => {
    if (loading) return;
    loading = true;
    const script = document.createElement('script');
    const finish = () => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      script.remove();
      loading = false;
      // The user may have switched back to Chinese while the download was in flight.
      if (status !== 'loading') return;
      if (window.BadmintonJapanese) setLanguage('ja');
      else notify('error');
    };
    const timer = setTimeout(finish, 15000);
    script.onload = script.onerror = finish;
    script.src = __JAPANESE_URL__;
    document.head.appendChild(script);
  };
  const setLanguage = next => {
    if (next === 'ja' && !window.BadmintonJapanese) {
      notify('loading');
      loadJapanese();
      return;
    }
    if (next === 'ja') prepareJapanese();
    const previous = language;
    language = next === 'ja' ? 'ja' : 'zh-TW';
    try { localStorage.setItem('badminton.language',language); } catch (_) {}
    if (ready && previous !== language) applyLanguage();
    notify(language);
  };
  const originalAlert = window.alert.bind(window), originalConfirm = window.confirm.bind(window);
  window.alert = message => originalAlert(translate(message));
  window.confirm = message => originalConfirm(translate(message));
  window.BadmintonI18n = { translate, remember, setLanguage, getLanguage: () => language, getStatus: () => status, subscribe };
  if (!ready) document.addEventListener('DOMContentLoaded', () => {
    ready = true;
    if (language === 'ja') applyLanguage();
  }, { once: true });
  let saved;
  try { saved = localStorage.getItem('badminton.language'); } catch (_) {}
  if (saved === 'ja') setLanguage('ja');
})();
