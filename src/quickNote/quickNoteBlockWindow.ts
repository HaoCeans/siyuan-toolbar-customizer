/**
 * 桌面端块格式一键记事 — 纯 BrowserWindow 方式
 */
import { showMessage } from 'siyuan'
import { t } from '../i18n/runtime'
import { createQuickNoteDraftBlock, deleteQuickNoteDraftBlock } from './kernelBlock'
import { resolveQuickNoteTargetConfig, type QuickNoteTargetConfig } from './targetConfig'
import { pluginInstance } from '../toolbarManager'
import { isLoggingEnabled, logger } from '../utils/logger'

const WIN_W = 300, WIN_H = 300, BOUNDS_KEY = '__qn_block_window_bounds'
const ALWAYS_ON_TOP_KEY = '__qn_block_window_always_on_top'
// 一次性迁移标记：老版本可能把「未置顶」误写进存储，升级后先重置为默认置顶
const ALWAYS_ON_TOP_DEFAULT_KEY = '__qn_block_window_top_default_v1'
function getQuickNoteTitle(): string {
  return t('quickNote.block.windowTitle', undefined, '⚡ 快捷记事')
}
// #windowWorkspace：思源为独立窗口插入的「保存为新窗口布局」按钮，记事弹窗用不到
const BASE_HIDE = '.layout-tab-bar,.protyle-title,.protyle-background,.protyle-scroll,#status,#windowWorkspace{display:none!important}'
const BREADCRUMB_HIDE = '.protyle-breadcrumb{display:none!important}'
const BREADCRUMB_SHOW = '.protyle-breadcrumb{margin-top:25px!important}'
// 第三方「层级导航」插件（og-hierachy-navigate）的面包屑渲染在思源原生 .protyle-breadcrumb 之外，
// 原生选择器覆盖不到：弹窗隐藏后再打开时该插件会重新渲染面包屑（弹窗中无存在意义，一律隐藏）
const THIRD_PARTY_BREADCRUMB_HIDE = '[class*="og-hierachy-navigate"]{display:none!important}'
// 拖拽热区 z-index:9999 会盖住右上角窗口按钮（窗口较窄时 50% 宽度正好压住置顶按钮及其左侧按钮，
// 上半截点不到只能拖窗）。把 .toolbar__window 抬到拖拽热区之上，并显式声明按钮区 no-drag。
const DRAG_CSS = '#qn-drag-handle{position:fixed;top:0;left:0;width:50%;height:36px;z-index:9999;-webkit-app-region:drag;cursor:grab}.toolbar__window{z-index:10000!important}.toolbar__window .toolbar__item{-webkit-app-region:no-drag!important}'
const FLOATING_RESET = 'html body .protyle-breadcrumb[data-input-method]:not(.protyle-breadcrumb__bar){display:none!important}'
const BLOCK_EMPTY_KEY = '__qn_block_empty'  // localStorage key：Protyle 是否为空
// 思源 3.8.10 起文档标题也是 .protyle-wysiwyg（嵌套在 .protyle-title 内）且排在正文之前，
// 注入脚本一律用它取正文编辑器，不能再用 document.querySelector('.protyle-wysiwyg')
const FIND_BODY_WYSIWYG_JS = `
      function __qnBodyWysiwyg(){
        try{
          var layout=window.siyuan&&window.siyuan.layout&&window.siyuan.layout.centerLayout;
          var found=null;
          (function walk(node){
            if(!node||found)return;
            var children=node.children||[];
            for(var i=0;i<children.length;i++){
              var item=children[i];
              if(!item||found)continue;
              var model=item.model;
              var protyle=model&&model.editor&&model.editor.protyle;
              if(protyle&&protyle.wysiwyg&&protyle.wysiwyg.element){found=protyle.wysiwyg.element;return}
              if(item.children)walk(item);
            }
          })(layout);
          if(found)return found;
        }catch(e){}
        var all=document.querySelectorAll('.protyle-wysiwyg');
        for(var i=0;i<all.length;i++){
          if(!all[i].closest('.protyle-title,.protyle-title__rich'))return all[i];
        }
        return null;
      }`
let qnWinId: number | null = null
let _currentDraftBlockId: string | null = null
// 当前块格式窗口的保存目标快照（创建时冻结）：「再次点击按钮打开目标文档」需要它
let _currentSaveTarget: QuickNoteTargetConfig | null = null
function _syncDraftBlockId(): void {
  try { (window as any).__qn_block_id = _currentDraftBlockId } catch {}
}
let _hideTimer: ReturnType<typeof setTimeout> | null = null  // 隐藏后到时间销毁窗口
let _creating = false  // 正在创建草稿/窗口：快捷键短时间连按时避免并发创建两个窗口
let _lastOpenAt = 0  // 最近一次显示/创建时间：同一按键被多个入口重复触发时，忽略紧接着的隐藏
let _saveBoundsTimer: ReturnType<typeof setTimeout> | null = null
let _lastBounds: { x: number; y: number; width: number; height: number } | null = null  // 最后已知的窗口位置缓存（在 closed 事件中兜底使用）

function getBW(): any { try { return (window as any).require?.('@electron/remote')?.BrowserWindow ?? null } catch { return null } }
function getMainId(): number | null { try { return (window as any).require?.('@electron/remote')?.getCurrentWindow?.()?.id ?? null } catch { return null } }
function focusMainWindow(): void { try { const m = getBW()?.fromId(getMainId()); if (m && !m.isDestroyed?.() && !m.isMinimized?.()) m.focus() } catch { /* ignore */ } }

/**
 * 允许块格式弹窗页使用 @electron/remote。
 * @electron/remote 2.x 对每个 webContents 默认禁用，思源只给主窗口/自带新建窗口 enable；
 * 不显式 enable 的话弹窗页里访问 remote.BrowserWindow / getCurrentWindow 会抛错，
 * 注入的「在思源打开当前文档」按钮（以及置顶/关闭钩子里的 remote 调用）都会静默失败。
 */
function enableRemoteForWindow(win: any): void {
  try {
    ;(window as any).require?.('@electron/remote')
      ?.require?.('@electron/remote/main')
      ?.enable?.(win?.webContents)
  } catch { /* ignore */ }
}

/**
 * 主窗口（非 window.html 独立窗口）的 Electron window id。
 * 弹窗内的「打开当前文档」按钮通过它把命令转发回主窗口执行 openTab。
 * 注意：本函数同时在主窗口和弹窗页内恢复（ensureQuickNoteBlockWindowHooks）中执行，
 * 在弹窗里调用时 getCurrentWindow() 是弹窗自己，不能直接拿来用，需按 URL 找主窗口。
 */
function getMainWindowIdForPopup(): number {
  try {
    const remote = (window as any).require?.('@electron/remote')
    const cur = remote?.getCurrentWindow?.()
    const curUrl = cur?.webContents?.getURL?.() || location.href
    if (!curUrl.includes('window.html')) return cur?.id ?? 0
    const all = remote?.BrowserWindow?.getAllWindows?.() || []
    let fallback = 0
    for (const w of all) {
      if (!w || w.isDestroyed?.() || w.id === cur?.id) continue
      const url = w.webContents?.getURL?.() || ''
      // BrowserWindow.getAllWindows() 顺序不固定（实测新窗口在前），必须按 URL 过滤：
      // 悬浮窗是 data: 页面，独立记事弹窗是 window.html，设置窗是 settings.html，
      // 都不能当成主窗口；主窗口是 /stage/build/app/ 或 /stage/build/app/index.html
      if (!url || url.startsWith('data:')) continue
      let pathname = ''
      try { pathname = new URL(url).pathname } catch { continue }
      if (pathname === '/stage/build/app/' || pathname === '/stage/build/app/index.html') return w.id
      if (pathname.endsWith('/window.html') || pathname.endsWith('/settings.html')) continue
      if (!fallback) fallback = w.id
    }
    return fallback
  } catch {
    return 0
  }
}

/**
 * 判断窗口是否为一键记事块格式弹窗。
 * 不能只依赖 __qn_block_window：插件重载后 @electron/remote 的窗口代理会重建，
 * 自定义属性丢失（日志里表现为"记事弹窗=false"），但窗口仍然存在并可能继续占用文档。
 * URL 里的 qn=1（新窗口）和 json 中的 ⚡ 标题 + pin（旧窗口）在重载后仍可读取。
 */
function isQuickNoteBlockWindow(win: any): boolean {
  if ((win as any).__qn_block_window === true) return true
  try {
    const rawUrl = win?.webContents?.getURL?.() || ''
    if (!rawUrl) return false
    const url = new URL(rawUrl)
    if (!url.pathname.endsWith('/window.html')) return false
    if (url.searchParams.get('qn') === '1') return true
    const rawJSON = url.searchParams.get('json')
    if (!rawJSON) return false
    const tabs = JSON.parse(rawJSON)
    if (!Array.isArray(tabs)) return false
    return tabs.some((tab: any) =>
      tab?.pin === true
      && Array.isArray(tab?.children?.action) && tab.children.action.includes('cb-get-focus')
      && typeof tab?.title === 'string' && tab.title.includes('⚡'))
  } catch {
    return false
  }
}

/** 从窗口 URL 的 json 参数恢复草稿块 ID（插件重载后模块变量会丢失，URL 不会） */
function getWindowDraftBlockId(win: any): string | null {
  try {
    const rawUrl = win?.webContents?.getURL?.() || ''
    const url = new URL(rawUrl)
    if (!url.pathname.endsWith('/window.html')) return null
    const rawJSON = url.searchParams.get('json')
    if (!rawJSON) return null
    const tabs = JSON.parse(rawJSON)
    if (!Array.isArray(tabs)) return null
    for (const tab of tabs) {
      const blockId = tab?.children?.blockId || tab?.children?.rootId
      if (typeof blockId === 'string' && blockId) return blockId
    }
  } catch { /* ignore */ }
  return null
}

/** 当前仍在运行的记事弹窗：优先模块内记录的 id，插件重载后按 URL 重新识别 */
function findBlockWindow(): any | null {
  const BW = getBW()
  if (!BW) return null
  try {
    const windows = (BW.getAllWindows?.() || []).filter((w: any) => w && !w.isDestroyed?.())
    if (qnWinId != null) {
      const tracked = windows.find((w: any) => w.id === qnWinId)
      if (tracked) return tracked
    }
    return windows.find((w: any) => isQuickNoteBlockWindow(w)) || null
  } catch {
    return null
  }
}

/** 接管已存在的记事弹窗：恢复 qnWinId 与草稿块 ID，避免插件重载后被当成残留销毁 */
function adoptBlockWindow(win: any): void {
  qnWinId = win?.id ?? null
  if (!_currentDraftBlockId) {
    const blockId = getWindowDraftBlockId(win)
    if (blockId) {
      _currentDraftBlockId = blockId
      _syncDraftBlockId()
      if (isLoggingEnabled()) logger.log('[QN-CLEANUP] 接管记事弹窗:', win?.id, blockId)
    }
  }
}

/** 隐藏后自动清理的等待秒数，0 表示不清理 */
function getAutoCleanupSeconds(): number {
  const raw = (pluginInstance?.desktopFeatureConfig as any)?.quickNoteBlockAutoCleanup ?? 5
  const seconds = Number(raw)
  if (!Number.isFinite(seconds)) return 5
  return Math.max(0, seconds)
}

/** 销毁所有记事弹窗（窗口标记 + URL 双重匹配，兼容插件重载后的残留窗口） */
function destroyAllBlockWindows(excludeId?: number): void {
  try {
    const BW = getBW()
    const mainId = getMainId()
    if (!BW) return
    for (const w of (BW.getAllWindows?.() || [])) {
      try {
        if (!w || w.isDestroyed?.() || w.id === mainId) continue
        // 排除自身：close 流程中调用时不能把自己提前 destroy（会跳过 close 内后续清理）
        if (excludeId !== undefined && w.id === excludeId) continue
        if (isQuickNoteBlockWindow(w)) {
          saveWindowAlwaysOnTop(w)
          w.destroy?.()
        }
      } catch { /* skip */ }
    }
  } catch { /* ignore */ }
}

/**
 * 启动/插件重载时接管仍在运行的记事弹窗。
 * 不能用 destroyAllBlockWindows 一刀切：0 秒常驻的隐藏弹窗会随插件重载保留下来，
 * 直接销毁会让下次快捷键打开变成新空草稿（表现为「设置了 0 秒还是被清空」）。
 * 同类重复窗口只保留第一个。
 */
export function adoptExistingBlockWindows(): void {
  // 只由主窗口接管：弹窗自己也加载插件，若在弹窗内执行会把自身之外的同类型窗口当重复项销毁
  if (pluginInstance?.isInWindow) return
  const BW = getBW()
  if (!BW) return
  try {
    const windows = (BW.getAllWindows?.() || []).filter((w: any) =>
      w && !w.isDestroyed?.() && isQuickNoteBlockWindow(w))
    if (windows.length === 0) return
    adoptBlockWindow(windows[0])
    // 插件重载后接管窗口：把运行中的真实置顶状态镜像到本机存储
    saveWindowAlwaysOnTop(windows[0])
    injectWindowHooks(windows[0])
    for (const w of windows.slice(1)) {
      try {
        saveWindowAlwaysOnTop(w)
        w.destroy?.()
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

/**
 * 手动清理一键记事（块格式）弹窗残留：销毁所有识别出的残留窗口并复位草稿状态。
 * 用途：思源主进程会用"窗口 hash 是否含目标文档 ID"决定点击文档时把焦点给哪个窗口；
 * 残留弹窗会让主窗口点日记/文档无反应（占用）。执行后残留窗口销毁，文档立即可正常打开。
 * （彻底方案见 DEV_NOTES：草稿块独立于日记；当前提供手动兜底）
 */
export function cleanupBlockWindowResidue(): void {
  destroyAllBlockWindows()
  _clearDraftTracking()
  // 不能在这里清空 BLOCK_EMPTY_KEY：closed 处理器要靠它区分空/非空草稿，
  // 提前清空会把非空草稿误判为空并删除。
}
function loadBounds(): any { try { const r = localStorage.getItem(BOUNDS_KEY); return r ? JSON.parse(r) : null } catch { return null } }
/** 一次性把「未置顶」的历史存储重置为默认置顶；之后用户手动取消置顶仍会记住 */
function ensureDefaultAlwaysOnTop(): void {
  try {
    if (localStorage.getItem(ALWAYS_ON_TOP_DEFAULT_KEY) === '1') return
    localStorage.setItem(ALWAYS_ON_TOP_KEY, '1')
    localStorage.setItem(ALWAYS_ON_TOP_DEFAULT_KEY, '1')
  } catch { /* ignore */ }
}

/** 上次窗口置顶状态；默认 true，保持旧版本的“打开即置顶”行为 */
function loadWindowAlwaysOnTop(): boolean {
  try {
    const saved = localStorage.getItem(ALWAYS_ON_TOP_KEY)
    return saved === null ? true : saved !== '0'
  } catch { return true }
}
/** 保存当前 BrowserWindow 的真实置顶状态；窗口已销毁时静默跳过，避免覆盖已有值 */
function saveWindowAlwaysOnTop(win: any): void {
  try {
    if (!win || win.isDestroyed?.() || typeof win.isAlwaysOnTop !== 'function') return
    localStorage.setItem(ALWAYS_ON_TOP_KEY, win.isAlwaysOnTop() ? '1' : '0')
  } catch { /* ignore */ }
}
function saveBounds(win: any): void {
  try {
    let b: any = null
    if (win && !win.isDestroyed?.()) {
      b = win.getBounds?.()
    }
    // 窗口已销毁时用缓存的最后位置（因为 close 事件走 destroy() 会跳过 close 事件，
    // 而 closed 事件中 isDestroyed() 可能已为 true，此时 getBounds() 不可用）
    if (!b) b = _lastBounds
    if (b) { _lastBounds = b; localStorage.setItem(BOUNDS_KEY, JSON.stringify(b)) }
  } catch { if (_lastBounds) { try { localStorage.setItem(BOUNDS_KEY, JSON.stringify(_lastBounds)) } catch {} } }
}

function saveBoundsThrottled(win: any): void {
  if (_saveBoundsTimer) return
  _saveBoundsTimer = setTimeout(() => { _saveBoundsTimer = null; saveBounds(win) }, 300)
}
function getBounds() {
  const s = loadBounds(); if (s) return s
  try { const sc = (window as any).require?.('@electron/remote')?.screen?.getPrimaryDisplay?.(); if (sc) { const { width: sw, height: sh } = sc.workAreaSize; return { x: Math.round(sw - WIN_W - 40), y: Math.round((sh - WIN_H) / 2), width: WIN_W, height: WIN_H } } } catch {}
  return { x: Math.round(window.screen.availWidth - WIN_W - 40), y: Math.round((window.screen.availHeight - WIN_H) / 2), width: WIN_W, height: WIN_H }
}

function _clearDraftTracking(): void {
  _currentDraftBlockId = null
  _syncDraftBlockId()
}

function _buildBlockUrl(blockId: string): string {
  const version = new URL(window.location.href).searchParams.get('v') || ''
  const vPart = version ? 'v=' + encodeURIComponent(version) + '&' : ''
  const json = encodeURIComponent(JSON.stringify([{
    title: getQuickNoteTitle(), pin: true, active: true,
    instance: 'Tab', action: 'Tab',
    children: { blockId, rootId: blockId, mode: 'wysiwyg', instance: 'Editor', action: ['cb-get-focus'] },
  }]))
  return window.location.protocol + '//' + window.location.host + '/stage/build/app/window.html?' + vPart + 'qn=1&json=' + json
}

// 清空 window.location.hash，防止 Electron 主进程通过 hash 中的 rootID
// 把其他窗口的文档焦点路由到这个弹窗
//
// 主进程按窗口 hash 匹配文档 ID（app/electron/main.js 的 siyuan-open-file），
// 窗口 hash 由 SiYuan 的 setModelsHash 写入（app/src/window/setHeader.ts）。
// Location.hash 是不可配置的自有属性，Object.defineProperty 会抛 TypeError（已实测），
// 因此无法拦截 setter，只能"写入后立刻清空"：hashchange 即时清除 + 轮询兜底。
// 窗口隐藏时轮询靠 webPreferences.backgroundThrottling=false 避免被节流。
function _getHashFixJS(): string {
  return `(function(){
	      var logEnabled=${isLoggingEnabled() ? 'true' : 'false'};
	      if (window.__qn_hashFixed) return;

	  window.__qn_hashFixed = true;

	  // 1. hash 变化后立刻清空（同文档导航事件，不受隐藏窗口定时器节流影响）
	  window.addEventListener('hashchange', function() {
	    if (window.location.hash) window.location.hash = '';
	  });

	  // 2. 拦截 history.pushState / replaceState：走 History API 的导航不触发 hashchange
	  try {
	    var _origPushState = history.pushState.bind(history);
	    var _origReplaceState = history.replaceState.bind(history);
	    history.pushState = function() {
	      _origPushState.apply(this, arguments);
	      if (window.location.hash) window.location.hash = '';
	    };
	    history.replaceState = function() {
	      _origReplaceState.apply(this, arguments);
	      if (window.location.hash) window.location.hash = '';
	    };
	    if(logEnabled) console.log('[QN-HASH] history API 拦截成功');
	  } catch(e) {
	    if(logEnabled) console.log('[QN-HASH] history API 拦截失败:', e);
	  }

	  // 3. 兜底：200ms 轮询（捕获通过 location.href 等其他途径设置的 hash）
	  window.__qn_hashTimer = setInterval(function() {
	    if (window.location.hash) window.location.hash = '';
	  }, 200);
	})()`
}

function _getInjectionScripts(): { hideJS: string; titleJS: string; closeHookJS: string; pinHookJS: string; openDocBtnJS: string; pollJS: string; hideFloatingJS: string; hideBreadcrumbJS: string; focusJS: string } {
  const quickNoteTitle = getQuickNoteTitle()
  const dragWindowTitle = t('quickNote.block.dragWindow', undefined, '拖动窗口')
  const openDocBtnLabel = t('quickNote.block.openTargetDoc', undefined, '在思源打开当前文档')
  const mainWindowId = getMainWindowIdForPopup()
  const toolbarOn = (pluginInstance?.desktopFeatureConfig as any)?.quickNoteToolbarVisible !== false
  const hideFloating = (pluginInstance?.desktopFeatureConfig as any)?.quickNoteHideFloatingToolbar !== false
  let hideCSS = BASE_HIDE + (toolbarOn ? BREADCRUMB_SHOW : BREADCRUMB_HIDE) + DRAG_CSS + THIRD_PARTY_BREADCRUMB_HIDE
  if (hideFloating) hideCSS += FLOATING_RESET
  return {
    hideJS: `(function(){
      var css=${JSON.stringify(hideCSS)};
      var s=document.getElementById('qn-hide-style');
      if(!s){s=document.createElement('style');s.id='qn-hide-style';document.head.appendChild(s);}
      // 每次注入都重写内容：插件热重载后旧 <style> 还在页面里，只判断 id 会保留旧 CSS
      if(s.textContent!==css)s.textContent=css;
      if(!document.getElementById('qn-drag-handle')){var d=document.createElement('div');d.id='qn-drag-handle';d.title=${JSON.stringify(dragWindowTitle)};document.body.appendChild(d);}
    })()`,
    titleJS: `(function(){
      if(window.__qnTitleLocked)return;
      window.__qnTitleLocked=true;
      var t=${JSON.stringify(quickNoteTitle)};
      document.title=t;
      try{Object.defineProperty(document,'title',{configurable:true,get:function(){return t},set:function(){return t}})}catch(e){}
    })()`,
    closeHookJS: `(function(){
      if(window.__qnCloseHookInstalled)return;
      window.__qnCloseHookInstalled=true;
      ${FIND_BODY_WYSIWYG_JS}
      function forceClose(){
        try{
          // 关闭前同步刷新空/非空标记：500ms 轮询可能还没跑到，父窗口 closed 处理器
          // 若读到旧的“空”状态会把刚输入的非空草稿误删
          try{
            var body=__qnBodyWysiwyg();
            if(body){
              var empty=(body.textContent||'').replace(/\\u200b/g,'').trim().length===0;
              localStorage.setItem('${BLOCK_EMPTY_KEY}',empty?'1':'0');
            }
          }catch(e){}
          // 先手动关 WebSocket，因为 destroy() 跳过 beforeunload
          try{
            if(window.__qnPollTimer){clearInterval(window.__qnPollTimer);window.__qnPollTimer=null}
            if(window.__qn_hashTimer){clearInterval(window.__qn_hashTimer);window.__qn_hashTimer=null}
            var ws=window.siyuan&&window.siyuan.ws;
            if(ws&&ws.ws&&ws.ws.readyState===1){
              try{ws.send('closews',{})}catch(e){}
              try{ws.ws.close(1000,'qn-close')}catch(e){}
            }
          }catch(e){}
          var remote=require('@electron/remote');
          var win=remote.getCurrentWindow();
          // 记录置顶状态：优先用 BrowserWindow 真实状态（DOM 里的 aria-label 可能过期），
          // 只有读不到真实状态时才回退到按钮 aria-label；必须在 destroy 前写入
          try{
            var savedTop=null;
            try{ savedTop=win.isAlwaysOnTop()?'1':'0' }catch(e){}
            if(savedTop===null){
              var pinEl=document.getElementById('pinWindow');
              var pinLabel=window.siyuan&&window.siyuan.languages&&window.siyuan.languages.pinWindow;
              if(pinEl&&pinLabel)savedTop=pinEl.getAttribute('aria-label')===pinLabel?'0':'1';
            }
            if(savedTop!==null)localStorage.setItem('${ALWAYS_ON_TOP_KEY}',savedTop);
          }catch(e){}
          // 用 destroy() 而非 close()：同步强制销毁，跳过 SiYuan 的 beforeunload 回调，
          // 不给它通过 history.pushState 设置 location.hash 的机会。
          // close() 会触发 beforeunload → SiYuan 清理代码写 hash → hash 被 Electron
          // 主进程记住 → siyuan-open-file 路由匹配到已销毁的僵尸窗口 → 日记打不开
          win.destroy();
        }catch(e){try{window.close()}catch(e2){}}
      }
      // 思源 3.8.11 起用进程级的 process.argv 判断 Windows 原生标题栏覆盖层
      // （app/electron/window/windowControlsOverlay.ts 给主窗口追加 --siyuan-window-controls-overlay）。
      // 思源启动时开启了 --process-per-site：同源窗口共享渲染进程，本弹窗虽然是无边框、
      // 没有原生覆盖层，也会读到主窗口的命令行参数，被误判为覆盖层 → 只插入一个不可见的
      // 占位符，不再绘制最小化/最大化/关闭按钮，右上角就只剩置顶按钮。
      // 这里在确认走了覆盖层分支但按钮缺失时，按思源原生结构补一套并接管点击。
      function addMissingControls(){
        try{
          if(document.getElementById('closeWindow'))return true;
          var bar=document.querySelector('.toolbar__window');
          if(!bar)return false;
          var overlay=document.documentElement.classList.contains('window-controls-overlay')||
            !!bar.querySelector('.window-controls-overlay__placeholder');
          // 非覆盖层分支思源会自己插入按钮（同一同步流程内完成），不能抢先添加造成重复
          if(!overlay)return false;
          if(bar.__qnControlsAdded)return false;
          var L=(window.siyuan&&window.siyuan.languages)||{};
          bar.insertAdjacentHTML('beforeend',
            '<div class="toolbar__item ariaLabel toolbar__item--win" aria-label="'+(L.min||'Minimize')+'" id="minWindow"><svg><use xlink:href="#iconMin"></use></svg></div>'+
            '<div class="toolbar__item ariaLabel toolbar__item--win" aria-label="'+(L.max||'Maximize')+'" id="maxWindow"><svg><use xlink:href="#iconMax"></use></svg></div>'+
            '<div class="toolbar__item ariaLabel toolbar__item--win" aria-label="'+(L.restore||'Restore')+'" id="restoreWindow"><svg><use xlink:href="#iconRestore"></use></svg></div>'+
            '<div class="toolbar__item ariaLabel toolbar__item--close" aria-label="'+(L.close||'Close')+'" id="closeWindow"><svg><use xlink:href="#iconClose"></use></svg></div>');
          bar.__qnControlsAdded=true;
          var ipc=require('electron').ipcRenderer;
          var min=bar.querySelector('#minWindow'),max=bar.querySelector('#maxWindow'),restore=bar.querySelector('#restoreWindow');
          if(min)min.addEventListener('click',function(){ipc.send('siyuan-cmd','minimize')});
          if(max)max.addEventListener('click',function(){ipc.send('siyuan-cmd','maximize')});
          if(restore)restore.addEventListener('click',function(){ipc.send('siyuan-cmd','restore')});
          return true;
        }catch(e){return false}
      }
      function hookCloseBtn(){
        var btn=document.getElementById('closeWindow');
        if(!btn)return false;
        btn.onclick=function(e){e.stopPropagation();e.preventDefault();forceClose();return false};
        return true;
      }
      function ensureControls(){addMissingControls();return hookCloseBtn()}
      // 思源初始化要等配置、语言和插件加载完，弹窗里插件多时可能超过 5 秒；
      // 轮询到按钮就位即停，最长等 60 秒。
      if(!ensureControls()){var t=setInterval(function(){if(ensureControls())clearInterval(t)},300);setTimeout(function(){clearInterval(t)},60000)}
      window.addEventListener('beforeunload',function(){
        try{
          var body=__qnBodyWysiwyg();
          if(body){
            var empty=(body.textContent||'').replace(/\\u200b/g,'').trim().length===0;
            localStorage.setItem('${BLOCK_EMPTY_KEY}',empty?'1':'0');
          }
        }catch(e){}
        if(window.__qnPollTimer){clearInterval(window.__qnPollTimer);window.__qnPollTimer=null}
        try{
          var ws=window.siyuan&&window.siyuan.ws;
          if(ws&&ws.ws&&ws.ws.readyState===1){
            try{ws.send('closews',{})}catch(e){}
            try{ws.ws.close(1000,'qn-close')}catch(e){}
          }
        }catch(e){}
      });
    })()`,
    // 镜像思源原生 #pinWindow 的状态：不替换原生 handler，只在其执行后记录用户选择
    pinHookJS: `(function(){
      if(window.__qnPinHookInstalled)return;
      window.__qnPinHookInstalled=true;
      var KEY='${ALWAYS_ON_TOP_KEY}';
      function hook(){
        var btn=document.getElementById('pinWindow');
        if(!btn||btn.__qnPinHooked)return false;
        btn.__qnPinHooked=true;
        btn.addEventListener('click',function(){
          // 原生 handler 同一次点击已先执行：用 aria-label 立即记录用户意图
          try{
            var pinLabel=window.siyuan&&window.siyuan.languages&&window.siyuan.languages.pinWindow;
            if(pinLabel)localStorage.setItem(KEY,btn.getAttribute('aria-label')===pinLabel?'0':'1');
          }catch(e){}
          // IPC 生效后读取 BrowserWindow 真实状态校正（可能尚未生效，最多等 1 秒）
          try{
            var remote=require('@electron/remote');
            var win=remote.getCurrentWindow();
            var before=win.isAlwaysOnTop();
            var tries=0;
            var timer=setInterval(function(){
              tries++;
              var now;
              try{ now=win.isAlwaysOnTop() }catch(e){ clearInterval(timer); return }
              if(now!==before||tries>=20){
                clearInterval(timer);
                try{localStorage.setItem(KEY,now?'1':'0')}catch(e){}
              }
            },50);
          }catch(e){}
        },false);
        return true;
      }
      if(!hook()){
        var timer=setInterval(function(){if(hook())clearInterval(timer)},300);
        setTimeout(function(){clearInterval(timer)},10000);
      }
    })()`,
    // 置顶按钮左侧的「在思源打开当前文档」按钮：点击后把命令转发到主窗口，
    // 由主窗口按弹窗绑定的保存目标（跟随当前文档 / 固定文档 / 日记草稿块所属文档）打开页签。
    openDocBtnJS: `(function(){
      // 重复注入（dom-ready + did-finish-load / 插件热重载）时重建按钮，确保最新样式与点击逻辑生效
      var stale=document.getElementById('qnOpenTargetDoc');
      if(stale)stale.remove();
      if(window.__qnOpenDocBtnTimer){clearInterval(window.__qnOpenDocBtnTimer);window.__qnOpenDocBtnTimer=null}
      window.__qnOpenDocBtnInstalled=true;
      var MAIN_ID=${JSON.stringify(mainWindowId)};
      var LABEL=${JSON.stringify(openDocBtnLabel)};
      // 主窗口页面评分：主界面 2 分，其它非独立窗口页 1 分，data: / window.html / settings.html 0 分
      function mainWindowScore(w){
        try{
          var url=(w&&w.webContents&&w.webContents.getURL&&w.webContents.getURL())||'';
          if(!url||url.indexOf('data:')===0)return 0;
          var p='';
          try{p=new URL(url).pathname}catch(e){return 0}
          if(p.indexOf('window.html')>=0||p.indexOf('settings.html')>=0)return 0;
          if(p==='/stage/build/app/'||p==='/stage/build/app/index.html')return 2;
          return 1;
        }catch(e){return 0}
      }
      function findMainWindow(){
        try{
          var remote=require('@electron/remote');
          var BW=remote&&remote.BrowserWindow;
          if(!BW)return null;
          if(MAIN_ID){
            var byId=BW.fromId(MAIN_ID);
            if(byId&&!byId.isDestroyed()&&mainWindowScore(byId)>=2)return byId;
          }
          var self=remote.getCurrentWindow?remote.getCurrentWindow():null;
          var all=BW.getAllWindows?BW.getAllWindows():[];
          var best=null,bestScore=0;
          for(var i=0;i<all.length;i++){
            var w=all[i];
            if(!w||w.isDestroyed()||(self&&w.id===self.id))continue;
            var score=mainWindowScore(w);
            if(score>=2)return w;
            if(score>bestScore){best=w;bestScore=score}
          }
          return best;
        }catch(e){}
        return null;
      }
      function openInMain(){
        try{
          var main=findMainWindow();
          if(!main||!main.webContents)return;
          var p=main.webContents.executeJavaScript('window.__qnOpenTargetDoc&&window.__qnOpenTargetDoc()');
          if(p&&p.catch)p.catch(function(){});
        }catch(e){}
      }
      function ensureBtn(){
        if(document.getElementById('qnOpenTargetDoc'))return true;
        var pin=document.getElementById('pinWindow');
        if(!pin||!pin.parentNode)return false;
        var btn=document.createElement('div');
        btn.id='qnOpenTargetDoc';
        btn.className='toolbar__item ariaLabel';
        btn.setAttribute('aria-label',LABEL);
        btn.setAttribute('role','button');
        btn.style.setProperty('-webkit-app-region','no-drag');
        // 思源全局样式有 svg{fill:currentColor}，会覆盖 fill="none" 属性把线性图标填成实心，
        // 这里用内联 style（优先级高于样式表）强制描边渲染 Lucide BookUp
        btn.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" style="fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;display:block;flex-shrink:0"><path d="M12 13V7"></path><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"></path><path d="m9 10 3-3 3 3"></path></svg>';
        btn.addEventListener('click',function(e){
          if(e){e.preventDefault();e.stopPropagation();}
          openInMain();
        });
        pin.parentNode.insertBefore(btn,pin);
        return true;
      }
      if(!ensureBtn()){
        window.__qnOpenDocBtnTimer=setInterval(function(){
          if(ensureBtn()){
            clearInterval(window.__qnOpenDocBtnTimer);
            window.__qnOpenDocBtnTimer=null;
          }
        },300);
        setTimeout(function(){
          if(window.__qnOpenDocBtnTimer){
            clearInterval(window.__qnOpenDocBtnTimer);
            window.__qnOpenDocBtnTimer=null;
          }
        },60000);
      }
    })()`,
    // 仅在"是否为空"状态变化时才写入 localStorage，避免每 500ms 无条件 setItem。
    // 用 localStorage 当前值作为真源（而非 window 变量缓存）：隐藏超时销毁窗口时
    // 父窗口会 removeItem 清空，若用变量缓存会与 localStorage 脱节，可能误删非空块。
    pollJS: `(function(){${FIND_BODY_WYSIWYG_JS}
      // 重载后重新注入时清掉旧定时器，避免重复轮询
      if(window.__qnPollTimer){clearInterval(window.__qnPollTimer);window.__qnPollTimer=null}
      window.__qnPollTimer=setInterval(function(){
        var w=__qnBodyWysiwyg();
        // 编辑器重渲染期间可能短暂取不到正文，此时不能判为空：否则会把非空草稿标记成空并被清理删除
        if(!w)return;
        var v=(w.textContent||'').replace(/\\u200b/g,'').trim().length===0?'1':'0';
        try{if(localStorage.getItem('${BLOCK_EMPTY_KEY}')!==v)localStorage.setItem('${BLOCK_EMPTY_KEY}',v)}catch(ex){}
      },500)
    })()`,
    hideFloatingJS: `(function(){
      if(window.__qnHideFloatingInstalled)return;
      window.__qnHideFloatingInstalled=true;
      var el=document.querySelector('.protyle-breadcrumb');
      if(el){el.style.setProperty('display','none','important');return;}
      var obs=new MutationObserver(function(){
        var el2=document.querySelector('.protyle-breadcrumb');
        if(!el2)return;
        el2.style.setProperty('display','none','important');
        obs.disconnect();
      });
      obs.observe(document.body,{childList:true,subtree:true});
      setTimeout(function(){try{obs.disconnect()}catch(e){}},5000);
    })()`,
    // 第三方「层级导航」插件的面包屑渲染时机不定（弹窗 show 恢复、注入新草稿块后都可能重新渲染），
    // 用持续 MutationObserver + 100ms 防抖兜底 CSS：observer 只建一个（__qnHideBreadcrumbObserver 复用），
    // 窗口销毁时随渲染进程自然终止，无需显式清理。
    hideBreadcrumbJS: `(function(){
      if(window.__qnHideBreadcrumbInstalled)return;
      window.__qnHideBreadcrumbInstalled=true;
      function hide(){
        var els=document.querySelectorAll('[class*="og-hierachy-navigate"]');
        for(var i=0;i<els.length;i++){els[i].style.setProperty('display','none','important')}
      }
      hide();
      if(window.__qnHideBreadcrumbObserver)return;
      var t=null;
      window.__qnHideBreadcrumbObserver=new MutationObserver(function(){
        if(t)return;
        t=setTimeout(function(){t=null;hide()},100);
      });
      window.__qnHideBreadcrumbObserver.observe(document.body,{childList:true,subtree:true});
    })()`,
    // 首次打开聚焦编辑器：窗口以 show:false 创建，SiYuan 在窗口隐藏期间就完成初始化（cb-get-focus），
    // 且文档内容经 WebSocket 异步到达后 wysiwyg 会整体重渲染，此前的焦点随节点替换丢失
    // → 表现为「光标闪一下就没，要手动点」。必须在窗口 show 之后再轮询聚焦。
    // ★ 选择器：contenteditable="true" 在 .protyle-wysiwyg 根元素自身（思源源码 wysiwyg/index.ts:504，
    //   桌面端恒为 true；子块没有独立 contenteditable）——后代选择器永远匹配不到，必须先查根。
    // ★ 绝不覆盖已有选区（removeAllRanges/addRange 禁用）：思源 insertHTML → getEditorRange 读的是
    //   实时选区（selection.ts:215），若被钉到「根元素末尾」（不在任何 [data-node-id] 块内），
    //   hasClosestBlock 找不到块 → 模板/粘贴等插入直接 return →「插入不显示」（v3.8.12 踩坑）。
    //   只在 focus() 后浏览器没有产生任何光标（rangeCount===0）时才补一个。
    // 用户 mousedown / keydown（捕获）或约 10s 超时退出；Promise 返回状态供主窗口日志诊断。
    focusJS: `(function(){
      ${FIND_BODY_WYSIWYG_JS}
      return new Promise(function(resolve){
        if(window.__qnFocusTimer){clearInterval(window.__qnFocusTimer);window.__qnFocusTimer=null}
        var tries=0
        function findEl(){
          var w=__qnBodyWysiwyg()
          if(!w)return null
          return (w.getAttribute('contenteditable')==='true')?w:w.querySelector('[contenteditable="true"]')
        }
        function stop(msg){
          if(window.__qnFocusTimer){clearInterval(window.__qnFocusTimer);window.__qnFocusTimer=null}
          document.removeEventListener('mousedown',stopOnce,true)
          document.removeEventListener('keydown',stopKey,true)
          resolve(msg)
        }
        var stopOnce=function(){stop('cancelled-by-mousedown')}
        var stopKey=function(){stop('cancelled-by-keydown')}
        document.addEventListener('mousedown',stopOnce,true)
        document.addEventListener('keydown',stopKey,true)
        window.__qnFocusTimer=setInterval(function(){
          tries++
          if(tries>100){stop('timeout');return}
          var el=findEl()
          if(!el)return
          var ae=document.activeElement
          if(ae&&(ae===el||el.contains(ae)))return
          el.focus()
          var sel=window.getSelection()
          if(sel && sel.rangeCount===0){
            var range=document.createRange()
            range.selectNodeContents(el)
            range.collapse(false)
            sel.addRange(range)
          }
        },100)
      })
    })()`,
  }
}

function _injectScripts(win: any, scripts: { hideJS: string; titleJS: string; closeHookJS: string; pinHookJS: string; openDocBtnJS: string; pollJS: string; hideFloatingJS: string; hideBreadcrumbJS: string; focusJS: string }, show: boolean): void {
  win.webContents.executeJavaScript(scripts.hideJS).catch(()=>{})
  win.webContents.executeJavaScript(scripts.titleJS).catch(()=>{})
  win.webContents.executeJavaScript(scripts.closeHookJS).catch(()=>{})
  win.webContents.executeJavaScript(scripts.pinHookJS).catch(()=>{})
  win.webContents.executeJavaScript(scripts.openDocBtnJS).catch(()=>{})
  win.webContents.executeJavaScript(scripts.pollJS).catch(()=>{})
  // 注入隐藏胶囊的脚本
  win.webContents.executeJavaScript(scripts.hideFloatingJS).catch((e: any) => logger.error('[QN-FLOAT] inject failed', e))
  // 注入隐藏第三方「层级导航」插件面包屑的脚本
  win.webContents.executeJavaScript(scripts.hideBreadcrumbJS).catch((e: any) => logger.error('[QN-BREADCRUMB] inject failed', e))
  try { win.setTitle(getQuickNoteTitle()) } catch {}
  if (show) {
    win.show(); win.focus()
    // show 之后再聚焦编辑器：创建时窗口隐藏，编辑器初始化焦点 + 异步内容重渲染都会把光标顶掉
    win.webContents.executeJavaScript(scripts.focusJS).then((s: unknown) => logger.log('[QN-FOCUS]', s)).catch(() => {})
  }
}

/** 给已存在/接管的窗口补注入全部钩子（脚本内部均有幂等保护） */
function injectWindowHooks(win: any): void {
  try {
    // 插件重载后接管已有弹窗：remote.enable 是主进程侧状态，插件重载不会丢失，
    // 但重新接管的窗口仍补一次（幂等），避免漏 enable 的旧窗口点击无反应
    enableRemoteForWindow(win)
    _injectScripts(win, _getInjectionScripts(), false)
    win?.webContents?.executeJavaScript?.(_getHashFixJS())?.catch?.(() => {})
  } catch { /* ignore */ }
}

/**
 * 弹窗页内自恢复：思源重载会把 reloadui 广播给所有 main 类型窗口（包括记事弹窗），
 * 弹窗 window.html 整页重载后父窗口之前通过 executeJavaScript 注入的脚本全部丢失，
 * 需要由弹窗里加载的本插件实例在 onLayoutReady 时重新安装一遍。
 * 判断当前窗口是否为本插件的块记事弹窗，避免误伤其他插件的独立窗口。
 */
function isCurrentWindowQuickNoteBlockWindow(): boolean {
  try {
    const url = new URL(window.location.href)
    if (!url.pathname.endsWith('/window.html')) return false
    if (url.searchParams.get('qn') === '1') return true
    const rawJSON = url.searchParams.get('json')
    if (!rawJSON) return false
    const tabs = JSON.parse(rawJSON)
    if (!Array.isArray(tabs)) return false
    return tabs.some((tab: any) =>
      tab?.pin === true
      && Array.isArray(tab?.children?.action) && tab.children.action.includes('cb-get-focus')
      && typeof tab?.title === 'string' && tab.title.includes('⚡'))
  } catch {
    return false
  }
}

export function ensureQuickNoteBlockWindowHooks(): void {
  if (!isCurrentWindowQuickNoteBlockWindow()) return
  if ((window as any).__qnBlockHooksInstalled) return
  ;(window as any).__qnBlockHooksInstalled = true
  try {
    const scripts = _getInjectionScripts()
    const req = (window as any).require || (typeof require === 'function' ? require : undefined)
    const run = (code: string): void => {
      try { new Function('require', code)(req) } catch (e) { logger.error('[QN-HOOK] inject failed:', e) }
    }
    run(scripts.hideJS)
    run(scripts.titleJS)
    run(scripts.closeHookJS)
    run(scripts.pinHookJS)
    run(scripts.openDocBtnJS)
    run(scripts.pollJS)
    run(scripts.hideFloatingJS)
    run(scripts.hideBreadcrumbJS)
    run(_getHashFixJS())
  } catch { /* ignore */ }
}

export function resolveSaveTarget(isFromButton: boolean): QuickNoteTargetConfig {
  // 与 windowDetector/悬浮窗共用同一套解析（临时配置 + 按钮级覆盖），勿再本地复制一份
  return resolveQuickNoteTargetConfig(isFromButton)
}

/** 清空弹窗 URL hash：主进程按 hash 中的文档 ID 路由跨窗口打开请求 */
function _clearWindowHash(win: any): void {
  try {
    const result = win?.webContents?.executeJavaScript("if(window.location.hash){window.location.hash=''}")
    result?.catch?.(() => {})
  } catch {}
}

function createOneWindow(blockId: string): boolean {
  // 销毁所有旧记事弹窗（匹配URL中的 ⚡ 标记）
  destroyAllBlockWindows()
  _clearDraftTracking()

  const BW = getBW()
  if (!BW) { showMessage(t('quickNote.block.unableCreateWindow', undefined, '无法创建窗口'), 3000, 'error'); return false }
  try {
    const bounds = getBounds()
    ensureDefaultAlwaysOnTop()
    const alwaysOnTop = loadWindowAlwaysOnTop()
    const win = new BW({
      show: false, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      minWidth: 300, minHeight: 200, alwaysOnTop,
      frame: false,
      // backgroundThrottling=false：窗口隐藏时仍保持 hash 轮询等定时器正常运行，
      // 否则 hash 可能在隐藏期间长期残留，导致主窗口点日记被路由到这个隐藏窗口
      title: getQuickNoteTitle(),
      webPreferences: {
        contextIsolation: false,
        nodeIntegration: true,
        backgroundThrottling: false,
      },
    })
    // 显式再设置一次：show:false 创建时个别 Electron 版本不会立即应用构造参数
    try { win.setAlwaysOnTop(alwaysOnTop) } catch { /* ignore */ }
    // 与 quickNoteFloatWindow 创建悬浮窗时同样显式 enable，注入脚本里的 remote 调用才能生效
    enableRemoteForWindow(win)
    qnWinId = win.id
    ;(win as any).__qn_block_window = true
    _currentDraftBlockId = blockId
    _syncDraftBlockId()
    try { localStorage.removeItem(BLOCK_EMPTY_KEY) } catch {}

    win.on('close', () => {
      // 关闭前保存真实置顶状态（destroy 只触发 closed，此时可能已无法读取）
      saveWindowAlwaysOnTop(win)
      // × 关闭弹窗时自动清理其它残留弹窗（防僵尸窗口 hash 占用导致主窗口点文档无反应）
      destroyAllBlockWindows(win.id)
      if (_hideTimer) { clearTimeout(_hideTimer); _hideTimer = null }
      if (_saveBoundsTimer) { clearTimeout(_saveBoundsTimer); _saveBoundsTimer = null }
      // 注意：不再主动清除 hash 轮询定时器，让它在渲染进程销毁时自然终止。
      // 若在此处 clearInterval，SiYuan 的 beforeunload 清理代码可能在 close 之后
      // 通过 history.pushState 设置 hash，而此时轮询已停、无法清空 hash。
      saveBounds(win)
    })
    win.on('resize', () => saveBoundsThrottled(win))
    win.on('move', () => saveBoundsThrottled(win))
    win.on('closed', () => {
      // 正常 close 路径已保存；destroy 路径由调用方在 destroy 前保存，这里再兜底一次
      saveWindowAlwaysOnTop(win)
      // 先保存位置（win.destroy() 只触发 closed，不触发 close，必须在此保存）
      if (_hideTimer) { clearTimeout(_hideTimer); _hideTimer = null }
      if (_saveBoundsTimer) { clearTimeout(_saveBoundsTimer); _saveBoundsTimer = null }
      saveBounds(win)
      const closingBlockId = _currentDraftBlockId
      _currentDraftBlockId = null
      _currentSaveTarget = null
      _syncDraftBlockId()
      if (qnWinId === win.id) qnWinId = null
      let isEmpty = true
      try { isEmpty = localStorage.getItem(BLOCK_EMPTY_KEY) !== '0'; localStorage.removeItem(BLOCK_EMPTY_KEY) } catch {}
      if (isEmpty && closingBlockId) { deleteQuickNoteDraftBlock(closingBlockId).catch(() => {}) }
    })

    const scripts = _getInjectionScripts()
    win.webContents.on('dom-ready', () => {
      win.webContents.executeJavaScript(scripts.hideJS).catch(()=>{})
      // 尽早注入窗口控制补丁：思源重载（reloadui 广播）会让弹窗整页重载，
      // 重载后 .toolbar__window 又只剩占位符，需要重新轮询补回最小化/最大化/关闭按钮
      win.webContents.executeJavaScript(scripts.closeHookJS).catch(()=>{})
      // 置顶按钮左侧的「在思源打开当前文档」按钮
      win.webContents.executeJavaScript(scripts.openDocBtnJS).catch(()=>{})
      // 尽早注入隐藏第三方层级导航面包屑的脚本（dom-ready 时该插件可能尚未初始化，靠 observer 兜底）
      win.webContents.executeJavaScript(scripts.hideBreadcrumbJS).catch(()=>{})
      // 尽早注入 hash 修复，赶在 SiYuan 内部路由设置 hash 之前
      win.webContents.executeJavaScript(_getHashFixJS()).then(() => {
        logger.log('[QN-HASH] dom-ready: HASH_FIX_JS 注入成功')
      }).catch((e: any) => {
        logger.error('[QN-HASH] dom-ready: HASH_FIX_JS 注入失败', e)
      })
    })
    // 首次加载需要 show/focus；重载（reloadui 广播、插件重载）后只补注入脚本，不再抢焦点
    let firstLoad = true
    win.webContents.on('did-finish-load', () => {
      const show = firstLoad
      firstLoad = false
      _injectScripts(win, _getInjectionScripts(), show)
    })
    // 主进程侧兜底：hash 一变化就清空。隐藏窗口的渲染进程定时器会被节流，
    // 而 executeJavaScript 仍会执行，避免主窗口点击文档时被路由到这里
    win.webContents.on('did-navigate-in-page', (_event: any, url: string, isMainFrame: boolean) => {
      if (!isMainFrame) return
      if (isLoggingEnabled()) {
        logger.log('[QN-HASH] 窗口 hash 变化，准备清空:', url)
      }
      _clearWindowHash(win)
    })
    win.loadURL(_buildBlockUrl(blockId))
    return true
  } catch (e) { logger.error('[QN-BlockWindow] 创建窗口失败:', e); showMessage(t('quickNote.block.createWindowFailed', undefined, '创建窗口失败'), 3000, 'error'); return false }
}

/** 隐藏块格式窗口（最小化，不销毁；非空草稿保留） */
function hideBlockWindow(existing: any): void {
  try {
    existing.hide()
    // 隐藏前确保 hash 不含文档 ID，避免主进程把主窗口的点击路由到隐藏窗口
    _clearWindowHash(existing)
    if (_hideTimer) {
      clearTimeout(_hideTimer)
      _hideTimer = null
    }
    const seconds = getAutoCleanupSeconds()
    if (isLoggingEnabled()) {
      logger.log('[QN-CLEANUP] 隐藏弹窗，自动清理秒数:', seconds)
    }
    // 0 表示不自动清理：隐藏窗口保持常驻，恢复显示后继续编辑原草稿
    if (!(seconds > 0)) return
    _hideTimer = setTimeout(() => {
      _hideTimer = null
      // 定时期间设置可能已改为 0：以触发时的配置为准，避免旧定时器继续清理
      if (!(getAutoCleanupSeconds() > 0)) return
      if (isLoggingEnabled()) logger.log('[QN-CLEANUP] 自动清理隐藏弹窗:', existing.id)
      // 不直接改思源编辑器 DOM：销毁隐藏窗口后，草稿由 closed 处理器按空/非空删除或保留，
      // 下次打开走正常建草稿 + 建窗口流程
      try {
        if (!existing.isDestroyed?.()) existing.destroy?.()
      } catch {}
    }, seconds * 1000)
  } catch { /* ignore */ }
}

/** 块格式窗口是否打开（含隐藏/最小化） */
export function isQuickNoteBlockWindowOpen(): boolean {
  return !!findBlockWindow()
}

/** 块格式窗口当前的保存目标快照（未知时返回 null） */
export function getQuickNoteBlockWindowTarget(): QuickNoteTargetConfig | null {
  return _currentSaveTarget
}

/** 块格式窗口当前草稿块 ID（日记/笔记本模式据此反查草稿块所属文档） */
export function getQuickNoteBlockDraftBlockId(): string | null {
  return _currentDraftBlockId
}

export async function toggleDesktopQuickNoteBlockWindow(isFromButton = false): Promise<boolean> {
  if (!getBW()) return false
  // 建窗口前有异步建草稿块，短时间连按快捷键会并发创建两个窗口（第二个销毁第一个）
  if (_creating) return false
  // show 恢复后需要补执行 hideBreadcrumbJS（第三方层级导航面包屑可能重新渲染）
  const scripts = _getInjectionScripts()
  const existing = findBlockWindow()
  if (existing) {
    // 插件重载后 qnWinId/草稿块 ID 会丢失，先接管再由下面的 show/hide 流程处理
    adoptBlockWindow(existing)
    // 镜像当前窗口的真实置顶状态，避免重载后与上次保存值不一致
    saveWindowAlwaysOnTop(existing)
    injectWindowHooks(existing)
    try {
      if (typeof existing.isVisible === 'function' && existing.isVisible()) {
        // 弹窗在后台（被其他窗口挡住）→ 拉到前台，不隐藏
        if (typeof existing.isFocused === 'function' && !existing.isFocused()) {
          existing.focus()
          _lastOpenAt = Date.now()
          return true
        }
        // 同一按键可能同时命中全局快捷键和按钮快捷键：刚显示后紧接着的隐藏要忽略，
        // 否则窗口会一闪而过，看起来像「打开就没了」
        if (Date.now() - _lastOpenAt < 300) return true
        // 弹窗在前台 → 隐藏（不强制聚焦主窗口，避免打断用户在其他软件的操作）
        hideBlockWindow(existing)
        return true
      }
      // 还没到清理时间又摁了快捷键：取消清理，恢复编辑
      if (_hideTimer) { clearTimeout(_hideTimer); _hideTimer = null }
      try { existing.setAlwaysOnTop?.(loadWindowAlwaysOnTop()) } catch { /* ignore */ }
      existing.show(); existing.focus()
      _lastOpenAt = Date.now()
      // show 恢复时第三方「层级导航」插件可能重新渲染面包屑，补一次隐藏（observer 复用，不会重复创建）
      existing.webContents.executeJavaScript(scripts.hideBreadcrumbJS).catch(()=>{})
      // 恢复显示后同样聚焦编辑器（隐藏期间焦点可能已丢失）
      existing.webContents.executeJavaScript(scripts.focusJS).then((s: unknown) => logger.log('[QN-FOCUS]', s)).catch(()=>{})
      return true
    } catch { /* 窗口在操作间隙被销毁，落到下面重新创建 */ }
  }
  // 找不到窗口：清理跟踪，创建新窗口
  qnWinId = null
  _clearDraftTracking()
  _creating = true
  try {
    const target = resolveSaveTarget(isFromButton)
    _currentSaveTarget = target
    if (target.saveType === 'document' && !target.documentId) { showMessage(t('quickNote.configureDocument', undefined, '请先配置文档 ID'), 3000, 'error'); return false }
    if (target.saveType === 'daily' && !target.notebookId) { showMessage(t('quickNote.configureNotebookSpaced', undefined, '请先配置笔记本 ID'), 3000, 'error'); return false }
    const blockId = await createQuickNoteDraftBlock(target)
    if (!blockId) { showMessage(t('quickNote.block.createFailed', undefined, '创建编辑块失败'), 3000, 'error'); return false }
    const created = createOneWindow(blockId)
    if (created) _lastOpenAt = Date.now()
    return created
  } finally {
    _creating = false
  }
}

export function destroyDesktopQuickNoteBlockWindow(): void {
  // 插件卸载同时发生在「更新/重载」和「禁用」两种场景：
  // 有内容的窗口保留，重载后由 adoptExistingBlockWindows() 接管，否则 0 秒常驻设置失效；
  // 空草稿窗口照常销毁并删除空块（空块由 closed 处理器删除）。
  // 保留的窗口即使处于显示状态也不影响使用；用户手动关闭时仍走正常 closed 流程。
  let keepDraftWindow = false
  try { keepDraftWindow = localStorage.getItem(BLOCK_EMPTY_KEY) === '0' } catch { /* ignore */ }
  try {
    const BW = getBW()
    const mainId = getMainId()
    if (BW) {
      for (const w of (BW.getAllWindows?.() || [])) {
        try {
          if (!w || w.isDestroyed?.() || w.id === mainId) continue
          if (!isQuickNoteBlockWindow(w)) continue
          if (keepDraftWindow) continue
          saveWindowAlwaysOnTop(w)
          w.destroy?.()
        } catch { /* skip */ }
      }
    }
  } catch { /* ignore */ }
  qnWinId = null
  // 不能无条件删除草稿块：内容已实时写入内核，删块等于丢笔记。
  // 空草稿由窗口 closed 处理器按 BLOCK_EMPTY_KEY 删除。
  if (_saveBoundsTimer) { clearTimeout(_saveBoundsTimer); _saveBoundsTimer = null }
  if (_hideTimer) { clearTimeout(_hideTimer); _hideTimer = null }
  focusMainWindow()
}

export function shouldUseDesktopQuickNoteBlockWindow(isFromButton = false): boolean {
  try { return (pluginInstance?.desktopFeatureConfig as any)?.quickNoteInputFormat === 'block' } catch { return false }
}
