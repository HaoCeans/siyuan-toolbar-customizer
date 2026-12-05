/**
 * 桌面端前一篇/后一篇文档导航模块
 * 功能：在桌面端显示悬浮导航栏，支持文档快速切换和拖拽
 */

import { logger } from '@/utils/logger'
import { t } from '../i18n/runtime'
import { fetchSyncPost, showMessage, openTab as siyuanOpenTab } from "siyuan"
import {
  getActiveProtyle,
  getDesktopFloatingAutoHideState,
  pluginInstance,
  subscribeDesktopFloatingAutoHide,
} from "../toolbarManager"
import type { ButtonConfig } from "../toolbarManager"
import { applyFloatPanelBackground, observeSiYuanThemeMode } from "./floatPanelBackground"
import { makeDraggable, restorePosition } from "./draggablePanel"
import { fetchAdjacentDocs as fetchAdjacentDocsShared } from "./docNavAdjacency"

// ===== 常量 =====
const PERSIST_KEY = 'desktopDocNavState'

// ===== 接口 =====
interface DocNavContext {
  saveData: (key: string, value: any) => Promise<void>
  loadData: (key: string) => Promise<any>
  eventBus: any
  bottomDistance?: number
  autoHideOnScroll?: boolean
  draggable?: boolean
  replaceCurrentTab?: boolean
}

interface DesktopDocNavState {
  isVisible: boolean
}

// ===== 模块状态 =====
let ctx: DocNavContext | null = null
let state: DesktopDocNavState = {
  isVisible: false
}

let navBar: HTMLElement | null = null
let injectedStyle: HTMLElement | null = null
let switchProtyleHandler: (() => void) & { cancel?: () => void } | null = null
let dragCleanup: (() => void) | null = null
let themeModeUnsubscribe: (() => void) | null = null

let prevDoc: { id: string; title: string } | null = null
let nextDoc: { id: string; title: string } | null = null
let isLoading = false
// 替换当前页签：点击上一篇/下一篇时，新文档占用当前页签，而不是新开一个页签
let replaceCurrentTab = false

// ===== 滚动隐藏状态 =====
let hiddenByScroll = false
let autoHideEnabled = false
let lastScrollTopForAutoHide: number | null = null
let lastAutoHideToggleAt = 0
const SCROLL_HIDE_THRESHOLD_PX = 15
const SCROLL_TOGGLE_COOLDOWN_MS = 200
const SCROLL_FADE_MS = 160
let boundScrollEl: HTMLElement | null = null
let scrollBindRetryTimer: ReturnType<typeof setInterval> | null = null
let scrollBindRetryCount = 0
let currentBottomDistance = 80

// ===== 文档全屏：提高层级，避免被思源 .fullscreen（z-index: 8）盖住 =====
let fullscreenObserver: MutationObserver | null = null
let observedProtyleEl: HTMLElement | null = null

// ===== 跟随底部悬浮胶囊滚动隐藏 =====
// 电脑端底部悬浮胶囊开启「滚动隐藏」后，导航栏不再自己做方向判断，
// 改为订阅胶囊的隐藏状态：同一时刻、同一时长一起淡出/淡入，视觉上与胶囊连成一体。
// 胶囊未启用滚动隐藏时，仍回落到本模块自己的滚动方向判断。
let followingCapsule = false
let capsuleUnsubscribe: (() => void) | null = null
let capsulePendingTimer: ReturnType<typeof setTimeout> | null = null
// 与胶囊保持一致的时序（见 toolbarManager.handleDesktopToolbarAutoHideScroll）
const CAPSULE_HIDE_DELAY_MS = 50   // 胶囊先置 body class，50ms 后再淡出
const CAPSULE_HIDE_FADE_MS = 160   // 胶囊 CSS transition: opacity 0.16s ease
const CAPSULE_SHOW_FADE_MS = 200   // 显示时胶囊改用 0.2s ease-out

// ===== 获取当前活动的 protyle 元素和文档信息 =====
function getCurrentDocId(): string | undefined {
  const protyle = getActiveProtyle()
  if (protyle?.block?.rootID) return protyle.block.rootID
  return undefined
}

function getCurrentNotebookId(): string {
  const protyle = getActiveProtyle()
  return protyle?.notebookId || ''
}

// ===== 获取相邻文档 =====
async function fetchDocInfo(docId: string): Promise<{ notebookId: string; parentPath: string } | null> {
  try {
    const response: any = await fetchSyncPost('/api/block/getBlockInfo', { id: docId })
    if (response?.code === 0 && response.data) {
      const box = response.data.box
      const docPath = response.data.path || ''
      const lastSlash = docPath.lastIndexOf('/')
      const parentPath = lastSlash > 0 ? docPath.substring(0, lastSlash) : '/'
      return { notebookId: box, parentPath }
    }
  } catch (err) {
    logger.warn('[DesktopDocNav] 获取文档信息失败:', err)
  }
  return null
}

async function fetchAdjacentDocs(): Promise<void> {
  // 每次刷新时顺便对齐全屏观察目标（切换文档后 Protyle 根节点会变）
  bindFullscreenObserver()
  if (isLoading) return

  const docId = getCurrentDocId()
  if (!docId) {
    prevDoc = null
    nextDoc = null
    updateNavButtons()
    return
  }

  isLoading = true

  try {
    const docInfo = await fetchDocInfo(docId)
    if (!docInfo?.notebookId) {
      prevDoc = null
      nextDoc = null
    } else {
      // 同目录按文件树顺序；日记在目录第一条/最后一条时跨父分支续页（见 docNavAdjacency）
      const adjacent = await fetchAdjacentDocsShared(docInfo.notebookId, docInfo.parentPath, docId)
      prevDoc = adjacent.prev
      nextDoc = adjacent.next
    }
  } catch (err) {
    logger.warn('[DesktopDocNav] 获取相邻文档失败:', err)
    prevDoc = null
    nextDoc = null
  } finally {
    isLoading = false
    updateNavButtons()
  }
}

// ===== 导航到文档 =====

/** 当前页签栏中处于焦点状态的页签头元素（用于「替换当前页签」） */
function getFocusedTabHeader(): HTMLElement | null {
  const activeWndTab = document.querySelector<HTMLElement>('.layout__wnd--active .layout-tab-bar .item--focus[data-type="tab-header"]')
  if (activeWndTab) return activeWndTab
  // 没有 .layout__wnd--active 时（如焦点在编辑区外）退回主编辑区
  return document.querySelector<HTMLElement>('.layout__center .layout-tab-bar .item--focus[data-type="tab-header"]')
}

/**
 * 替换当前页签：新文档已在同一页签栏中打开后，关闭原来的页签。
 * 只有新旧页签同属一个页签栏时才关闭，避免误关其它分屏 / 窗口的页签；
 * 固定页签不关闭（思源的关闭按钮对固定页签是「取消固定」）。
 */
function closeReplacedTab(oldTabHead: HTMLElement): void {
  if (!oldTabHead.isConnected) return
  if (oldTabHead.classList.contains('item--pin')) {
    logger.log('[DesktopDocNav] 当前页签已固定，保持新页签打开')
    return
  }
  const focusedHead = getFocusedTabHeader()
  if (!focusedHead || focusedHead === oldTabHead) return
  if (focusedHead.parentElement !== oldTabHead.parentElement) return
  // 走思源页签自带的关闭按钮逻辑（点击 item__close），不直接操作内部布局 API
  const closeButton = oldTabHead.querySelector<HTMLElement>('.item__close')
  closeButton?.click()
}

async function navigateTo(direction: 'prev' | 'next'): Promise<boolean> {
  const target = direction === 'prev' ? prevDoc : nextDoc
  if (!target) return false

  // 替换模式下先记下当前页签，等新文档打开后再关掉它
  const oldTabHead = replaceCurrentTab ? getFocusedTabHeader() : null

  // 立刻清掉 prev/next 防止连点
  prevDoc = null
  nextDoc = null
  updateNavButtons()

  try {
    await siyuanOpenTab({
      app: pluginInstance?.app,
      doc: {
        id: target.id
      }
    })
    if (oldTabHead) closeReplacedTab(oldTabHead)
    // 主动刷新：不依赖 switch-protyle 事件（可能延迟或不触发）
    setTimeout(() => fetchAdjacentDocs(), 200)
    return true
  } catch (err) {
    logger.error('[DesktopDocNav] 打开文档失败:', err)
    showMessage(t('navigation.common.openDocumentFailed', undefined, '打开文档失败'), 3000, 'error')
    // 恢复 prev/next 状态
    fetchAdjacentDocs()
    return false
  }
}

// ===== 对外导出：供 TTS 朗读完成自动切文档 =====
/**
 * 导航到上一篇/下一篇文档。
 * 先刷新相邻文档列表再导航，返回是否成功切换。
 */
export async function navigateToAdjacentDoc(direction: 'prev' | 'next'): Promise<boolean> {
  await fetchAdjacentDocs()
  return navigateTo(direction)
}

// ===== Switch-protyle handler 工厂 =====
/** 创建带防抖的文档切换处理器，每次调用返回新闭包，需先 off 旧引用再 on */
function createSwitchProtyleHandler(): (() => void) & { cancel?: () => void } {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
	  const handler = () => {
	    if (!state.isVisible) return
	    if (debounceTimer) clearTimeout(debounceTimer)
	    debounceTimer = setTimeout(() => {
	      debounceTimer = null
	      // 重置滚动基准
	      lastScrollTopForAutoHide = null
	      lastAutoHideToggleAt = 0
	      // 如果之前被滚动隐藏了，切文档时恢复可见
	      if (hiddenByScroll && navBar) {
	        hiddenByScroll = false
	        navBar.style.transition = 'none'
	        navBar.style.opacity = '1'
	        navBar.style.pointerEvents = ''
	      }
	      // 切标签页后滚动容器变了，按当前驱动（跟随胶囊 / 自身判断）重新对齐
	      if (autoHideEnabled) {
	        syncAutoHideDriver()
	      }
	      fetchAdjacentDocs()
	    }, 300)
	  }
  handler.cancel = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }
  return handler
}

// ===== 文档全屏：层级同步 =====
/** 当前应观察的 Protyle 根节点：全屏时优先锁定全屏编辑器 */
function getActiveProtyleRootElement(): HTMLElement | null {
  const fullscreenEl = document.querySelector('.protyle.fullscreen') as HTMLElement | null
  if (fullscreenEl) return fullscreenEl

  const protyle = getActiveProtyle()
  const element = protyle?.element as HTMLElement | undefined
  if (element?.isConnected) return element

  const content = getDesktopContentScrollElement()
  return (content?.closest('.protyle') as HTMLElement | null) ?? null
}

/** 根据全屏状态切换导航栏层级；进入全屏时顺便恢复被滚动隐藏的导航栏 */
function applyFullscreenLayout(): void {
  if (!navBar) return

  const isFullscreen = Boolean(document.querySelector('.protyle.fullscreen'))
  const wasFullscreen = navBar.classList.contains('desktop-doc-nav--fullscreen')
  navBar.classList.toggle('desktop-doc-nav--fullscreen', isFullscreen)

  if (isFullscreen && !wasFullscreen) {
    // 进入全屏时思源会 resize 编辑器，可能触发一次滚动事件；
    // 重置滚动隐藏状态，保证导航栏立刻可见
    hiddenByScroll = false
    lastScrollTopForAutoHide = null
    lastAutoHideToggleAt = 0
    navBar.style.opacity = '1'
    navBar.style.pointerEvents = ''
  }
}

/** 观察活动 Protyle 根节点的 class，捕获思源 .fullscreen 的增删 */
function bindFullscreenObserver(): void {
  if (!navBar) {
    unbindFullscreenObserver()
    return
  }

  const root = getActiveProtyleRootElement()
  if (root === observedProtyleEl) {
    applyFullscreenLayout()
    return
  }

  unbindFullscreenObserver()
  observedProtyleEl = root
  if (!root) return

  fullscreenObserver = new MutationObserver(() => applyFullscreenLayout())
  fullscreenObserver.observe(root, { attributes: true, attributeFilter: ['class'] })
  applyFullscreenLayout()
}

function unbindFullscreenObserver(): void {
  if (fullscreenObserver) {
    fullscreenObserver.disconnect()
    fullscreenObserver = null
  }
  observedProtyleEl = null
}

// ===== DOM 构建 =====
function injectStyles(): void {
  if (injectedStyle) return
  const style = document.createElement('style')
  style.id = 'desktop-doc-nav-style'
  style.textContent = `
    #desktop-doc-nav-bar {
      position: fixed;
      z-index: 5;
      display: flex;
      gap: 8px;
      background: rgba(255,255,255,0.85);
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      border-radius: 12px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.12), 0 0 0 0.5px rgba(0,0,0,0.06);
      padding: 6px;
      border: 0.5px solid rgba(0,0,0,0.08);
    }
    /* 思源文档全屏 .protyle.fullscreen 是 z-index: 8，导航栏需高于它才能显示 */
    #desktop-doc-nav-bar.desktop-doc-nav--fullscreen {
      z-index: 9;
    }
    .desktop-doc-nav-btn {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 12px;
      border: none;
      background: transparent;
      color: #1c1c1e;
      font-size: 13px;
      font-weight: 500;
      border-radius: 8px;
      cursor: pointer;
      transition: background 0.15s ease;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 240px;
    }
    .desktop-doc-nav-btn:hover:not(:disabled) {
      background: rgba(0,0,0,0.04);
    }
    .desktop-doc-nav-btn:active:not(:disabled) {
      background: rgba(0,0,0,0.08);
    }
    .desktop-doc-nav-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .desktop-doc-nav-icon {
      font-size: 16px;
      flex-shrink: 0;
    }
    html[data-theme-mode="dark"] #desktop-doc-nav-bar {
      background: rgba(30,30,30,0.85);
      border-color: rgba(255,255,255,0.1);
      box-shadow: 0 4px 24px rgba(0,0,0,0.3), 0 0 0 0.5px rgba(255,255,255,0.05);
    }
    html[data-theme-mode="dark"] .desktop-doc-nav-btn {
      color: #f5f5f7;
    }
  `
  document.head.appendChild(style)
  injectedStyle = style
}

function removeStyles(): void {
  if (injectedStyle) {
    injectedStyle.remove()
    injectedStyle = null
  }
}

function updateNavButtons(): void {
  const prevBtn = navBar?.querySelector('.desktop-doc-nav-prev') as HTMLButtonElement | null
  const nextBtn = navBar?.querySelector('.desktop-doc-nav-next') as HTMLButtonElement | null

  if (prevBtn) {
    prevBtn.disabled = !prevDoc
    prevBtn.innerHTML = `<span class="desktop-doc-nav-icon">←</span><span>${prevDoc?.title ? truncateTitle(prevDoc.title, 20) : t('navigation.docNav.previous', undefined, '上一篇')}</span>`
  }

  if (nextBtn) {
    nextBtn.disabled = !nextDoc
    nextBtn.innerHTML = `<span>${nextDoc?.title ? truncateTitle(nextDoc.title, 20) : t('navigation.docNav.next', undefined, '下一篇')}</span><span class="desktop-doc-nav-icon">→</span>`
  }
}

function truncateTitle(title: string, maxLen = 20): string {
  if (!title) return t('navigation.common.untitled', undefined, '未命名')
  return title.length > maxLen ? title.substring(0, maxLen) + '...' : title
}

// ===== 滚动自动隐藏 =====
function handleScrollAutoHide(): void {
  if (!state.isVisible) return
  if (!autoHideEnabled) return
  if (!navBar) return
  // 跟随胶囊时由订阅回调驱动，这里不做方向判断（避免两套阈值互相打架）
  if (followingCapsule) return

  const scrollEl = boundScrollEl || getDesktopContentScrollElement()
  if (!scrollEl) return

  const now = Date.now()
  const st = scrollEl.scrollTop

  if (lastScrollTopForAutoHide == null) {
    lastScrollTopForAutoHide = st
    return
  }

  const delta = st - lastScrollTopForAutoHide
  lastScrollTopForAutoHide = st

  if (now - lastAutoHideToggleAt < SCROLL_TOGGLE_COOLDOWN_MS) return

  if (!hiddenByScroll && delta > SCROLL_HIDE_THRESHOLD_PX) {
    // 上滑 → 隐藏
    hiddenByScroll = true
    lastAutoHideToggleAt = now
    navBar.style.transition = `opacity ${SCROLL_FADE_MS}ms ease`
    navBar.style.opacity = '0'
    navBar.style.pointerEvents = 'none'
  } else if (hiddenByScroll && delta < -SCROLL_HIDE_THRESHOLD_PX) {
    // 下滑 → 显示
    hiddenByScroll = false
    lastAutoHideToggleAt = now
    navBar.style.transition = `opacity ${SCROLL_FADE_MS}ms ease`
    navBar.style.opacity = '1'
    navBar.style.pointerEvents = ''
  }
}

function getDesktopContentScrollElement(): HTMLElement | null {
  const protyle = getActiveProtyle()
  if (protyle?.contentElement) return protyle.contentElement as HTMLElement
  const visibleProtyle = document.querySelector('.protyle:not(.fn__hidden):not(.fn__none)')
  if (visibleProtyle) {
    return visibleProtyle.querySelector('.protyle-content') as HTMLElement | null
  }
  return null
}

function bindScrollListener(): void {
  const el = getDesktopContentScrollElement()
  if (!el) return

  if (boundScrollEl && boundScrollEl !== el) {
    boundScrollEl.removeEventListener('scroll', handleScrollAutoHide as any)
    boundScrollEl = null
  }

  if (boundScrollEl === el) return
  boundScrollEl = el
  boundScrollEl.addEventListener('scroll', handleScrollAutoHide as any, { passive: true })
}

function startScrollBindRetry(): void {
  if (boundScrollEl) return
  if (scrollBindRetryTimer) return

  scrollBindRetryCount = 0
  scrollBindRetryTimer = setInterval(() => {
    scrollBindRetryCount++
    bindScrollListener()
    if (boundScrollEl || scrollBindRetryCount >= 30) {
      if (scrollBindRetryTimer) clearInterval(scrollBindRetryTimer)
      scrollBindRetryTimer = null
    }
  }, 200)
}

function ensureScrollListenerBound(): void {
  if (followingCapsule) return
  bindScrollListener()
  if (!boundScrollEl) startScrollBindRetry()
}

function detachScrollListener(): void {
  if (boundScrollEl) {
    boundScrollEl.removeEventListener('scroll', handleScrollAutoHide as any)
    boundScrollEl = null
  }
  if (scrollBindRetryTimer) {
    clearInterval(scrollBindRetryTimer)
    scrollBindRetryTimer = null
  }
}

// ===== 跟随胶囊：状态应用与订阅 =====
/** 按胶囊的隐藏状态与相同时序淡出/淡入导航栏 */
function applyCapsuleHiddenState(hidden: boolean): void {
  if (!navBar) return
  if (capsulePendingTimer) {
    clearTimeout(capsulePendingTimer)
    capsulePendingTimer = null
  }

  if (hidden) {
    // 与胶囊对齐：50ms 后再开始淡出，避免胶囊已淡出、导航栏还停留一拍
    capsulePendingTimer = setTimeout(() => {
      capsulePendingTimer = null
      if (!navBar || !followingCapsule) return
      hiddenByScroll = true
      navBar.style.transition = `opacity ${CAPSULE_HIDE_FADE_MS}ms ease`
      navBar.style.opacity = '0'
      navBar.style.pointerEvents = 'none'
    }, CAPSULE_HIDE_DELAY_MS)
    return
  }

  hiddenByScroll = false
  navBar.style.transition = `opacity ${CAPSULE_SHOW_FADE_MS}ms ease-out`
  navBar.style.opacity = '1'
  navBar.style.pointerEvents = ''
}

/** 订阅胶囊状态：运行中开关胶囊滚动隐藏时也能立即切换驱动方式 */
function ensureCapsuleSubscription(): void {
  if (capsuleUnsubscribe) return
  capsuleUnsubscribe = subscribeDesktopFloatingAutoHide((hidden) => {
    if (!autoHideEnabled || !navBar) return
    const capsule = getDesktopFloatingAutoHideState()
    if (!capsule.active) {
      // 胶囊滚动隐藏已被关闭：回落到自身判断
      syncAutoHideDriver()
      return
    }
    followingCapsule = true
    applyCapsuleHiddenState(hidden)
  })
}

/** 解除跟随并把导航栏恢复可见 */
function stopCapsuleFollow(): void {
  followingCapsule = false
  if (capsulePendingTimer) {
    clearTimeout(capsulePendingTimer)
    capsulePendingTimer = null
  }
  if (navBar) {
    navBar.style.removeProperty('transition')
    navBar.style.opacity = '1'
    navBar.style.pointerEvents = ''
  }
  hiddenByScroll = false
}

/** 解绑胶囊订阅并恢复可见（导航栏移除/卸载时调用） */
function disposeCapsuleFollow(): void {
  stopCapsuleFollow()
  if (capsuleUnsubscribe) {
    capsuleUnsubscribe()
    capsuleUnsubscribe = null
  }
}

/**
 * 按当前配置决定由谁驱动滚动隐藏：
 * - 胶囊已启用滚动隐藏 → 跟随胶囊（同一时刻、同一时长）
 * - 否则 → 使用自身的滚动方向判断
 */
function syncAutoHideDriver(): void {
  if (!autoHideEnabled || !navBar) {
    detachScrollListener()
    stopCapsuleFollow()
    return
  }
  ensureCapsuleSubscription()

  const capsule = getDesktopFloatingAutoHideState()
  if (capsule.active) {
    followingCapsule = true
    // 交给胶囊驱动，自身滚动监听退出，避免两套阈值各隐藏一次
    detachScrollListener()
    applyCapsuleHiddenState(capsule.hidden)
    return
  }

  if (followingCapsule) stopCapsuleFollow()
  ensureScrollListenerBound()
}


function createNavBar(bottomDistance?: number): void {
  if (navBar) return

  injectStyles()

  navBar = document.createElement('div')
  navBar.id = 'desktop-doc-nav-bar'
  // 初始可见
  navBar.style.opacity = '1'

  const prevBtn = document.createElement('button')
  prevBtn.className = 'desktop-doc-nav-btn desktop-doc-nav-prev'
  prevBtn.disabled = true
  prevBtn.innerHTML = `<span class="desktop-doc-nav-icon">←</span><span>${t('navigation.docNav.previous', undefined, '上一篇')}</span>`
  prevBtn.addEventListener('click', () => navigateTo('prev'))

  const nextBtn = document.createElement('button')
  nextBtn.className = 'desktop-doc-nav-btn desktop-doc-nav-next'
  nextBtn.disabled = true
  nextBtn.innerHTML = `<span>${t('navigation.docNav.next', undefined, '下一篇')}</span><span class="desktop-doc-nav-icon">→</span>`
  nextBtn.addEventListener('click', () => navigateTo('next'))

  navBar.appendChild(prevBtn)
  navBar.appendChild(nextBtn)

  document.body.appendChild(navBar)

  // 全屏状态观察：进入文档全屏时提高层级，避免被 .fullscreen 盖住
  bindFullscreenObserver()

  fetchAdjacentDocs()

	  // 恢复位置或使用默认位置
	  const bd = bottomDistance ?? currentBottomDistance
	  const restored = restorePosition(navBar)
	  if (restored) {
	    // 恢复保存的 left 位置，但用配置的底部距离覆盖垂直位置
	    navBar.style.top = 'auto'
	    navBar.style.bottom = bd + 'px'
	  } else {
	    // 默认位置：底部居中，距离底部可配置
	    navBar.style.left = '50%'
	    navBar.style.bottom = bd + 'px'
	    navBar.style.right = 'auto'
	    navBar.style.transform = 'translateX(-50%)'
	  }

  // 启用拖拽（默认开启，兼容旧配置；关闭时仍恢复已保存位置）
  if (ctx?.draggable !== false) {
    dragCleanup = makeDraggable(navBar, {
      handleSelector: undefined,
      boundary: 'window'
    })
  }

  // 绑定滚动隐藏：胶囊启用滚动隐藏时跟随胶囊，否则自身判断方向
	  if (autoHideEnabled) {
	    syncAutoHideDriver()
	  }
}

function removeNavBar(): void {
  unbindFullscreenObserver()

  if (dragCleanup) {
    dragCleanup()
    dragCleanup = null
  }

  detachScrollListener()
  // 先解除胶囊订阅并恢复可见，再移除元素（避免回调里访问已移除的节点）
  disposeCapsuleFollow()

  if (navBar) {
    navBar.remove()
    navBar = null
  }
  removeStyles()
}

// ===== 持久化 =====
async function persistState(): Promise<void> {
  if (!ctx) return
  await ctx.saveData(PERSIST_KEY, {
    isVisible: state.isVisible,
    bottomDistance: currentBottomDistance
  })
}

async function loadState(): Promise<void> {
  if (!ctx) return
  try {
    const saved = await ctx.loadData(PERSIST_KEY)
    if (saved) {
      state = {
        isVisible: saved.isVisible ?? false
      }
      if (typeof saved.bottomDistance === 'number') {
        currentBottomDistance = saved.bottomDistance
      }
    }
  } catch (err) {
    logger.warn('[DesktopDocNav] 加载状态失败:', err)
  }
}

// ===== 公开 API =====
export async function init(context: DocNavContext): Promise<void> {
  // 悬浮弹窗中不显示（块格式记事窗、纯文本悬浮窗等）
  if (location.href.includes('window.html') || location.href.startsWith('data:text/html')) return

  ctx = context

  if (!themeModeUnsubscribe) {
    themeModeUnsubscribe = observeSiYuanThemeMode(() => {
      if (navBar) applyFloatPanelBackground(navBar, undefined, 0.85)
    })
  }

  await loadState()

  // 从 context 恢复底部距离和滚动隐藏开关（按钮配置 > 持久化状态）
  // 注意：只要按钮配置里定义了底部距离就以它为准，不能只在「当前仍是默认 80」时覆盖，
  // 否则改过距离并重载后，持久化的旧值会把新配置顶掉（表现为设置不生效）。
  if (context.bottomDistance !== undefined) {
    currentBottomDistance = context.bottomDistance
  }
  if (context.autoHideOnScroll !== undefined) {
    autoHideEnabled = context.autoHideOnScroll
  }
  replaceCurrentTab = context.replaceCurrentTab === true

  if (state.isVisible) {
    createNavBar()
    applyFloatPanelBackground(navBar, undefined, 0.85)
  }

  // 监听文档切换事件（300ms 防抖，避免快速切标签时大量 API）
  // 先移除旧的 handler（防止 init 重入泄漏），再创建新的
  if (switchProtyleHandler) {
    switchProtyleHandler.cancel?.()
    context.eventBus.off('switch-protyle', switchProtyleHandler)
    context.eventBus.off('loaded-protyle-dynamic', switchProtyleHandler)
    switchProtyleHandler = null
  }
  switchProtyleHandler = createSwitchProtyleHandler()
  context.eventBus.on('switch-protyle', switchProtyleHandler)
  context.eventBus.on('loaded-protyle-dynamic', switchProtyleHandler)
}

export function toggleVisibility(config: ButtonConfig): void {
  // 悬浮弹窗 / 独立窗口中不显示
  if (location.href.includes('window.html') || location.href.startsWith('data:text/html')) {
    showMessage(t('navigation.common.mainWindowOnly', undefined, '此功能仅支持主窗口'), 1500, 'info')
    return
  }

  // 只在桌面端运行
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
  if (isMobile) {
    showMessage(t('navigation.common.desktopOnly', undefined, '此功能仅支持桌面端'), 1500, 'error')
    return
  }

	  state.isVisible = !state.isVisible

	  if (state.isVisible) {
	    // 从配置读取滚动隐藏开关和底部距离（配置优先，其次持久化状态，最后默认值）
	    autoHideEnabled = config.autoHideOnScroll ?? false
	    currentBottomDistance = config.bottomDistance ?? currentBottomDistance
    replaceCurrentTab = config.docNavReplaceTab ?? false
    hiddenByScroll = false
    lastScrollTopForAutoHide = null
    lastAutoHideToggleAt = 0

    createNavBar(config.bottomDistance)
    applyFloatPanelBackground(navBar, config.floatOpacity, 0.85)
    // 注册 EventBus 监听（先 off 旧再 on 新，处理 init 时 handler 为空的情况）
    if (ctx) {
      if (switchProtyleHandler) {
        switchProtyleHandler.cancel?.()
        ctx.eventBus.off('switch-protyle', switchProtyleHandler)
        ctx.eventBus.off('loaded-protyle-dynamic', switchProtyleHandler)
        switchProtyleHandler = null
      }
      switchProtyleHandler = createSwitchProtyleHandler()
      ctx.eventBus.on('switch-protyle', switchProtyleHandler)
      ctx.eventBus.on('loaded-protyle-dynamic', switchProtyleHandler)
    }

    if (config.showNotification !== false) {
      showMessage(t('navigation.docNav.shown', undefined, '文档导航已显示'), 1500, 'info')
    }
  } else {
    removeNavBar()
    // 隐藏时移除 EventBus 监听，避免后台无效触发
    if (ctx && switchProtyleHandler) {
      switchProtyleHandler.cancel?.()
      ctx.eventBus.off('switch-protyle', switchProtyleHandler)
      ctx.eventBus.off('loaded-protyle-dynamic', switchProtyleHandler)
      switchProtyleHandler = null
    }

    // 重置滚动隐藏状态
    autoHideEnabled = false
    hiddenByScroll = false
    lastScrollTopForAutoHide = null

    if (config.showNotification !== false) {
      showMessage(t('navigation.docNav.hidden', undefined, '文档导航已隐藏'), 1500, 'info')
    }
  }

  persistState()
}

export function cleanup(): void {
  if (ctx && switchProtyleHandler) {
    switchProtyleHandler.cancel?.()
    ctx.eventBus.off('switch-protyle', switchProtyleHandler)
    ctx.eventBus.off('loaded-protyle-dynamic', switchProtyleHandler)
    switchProtyleHandler = null
  }

  removeNavBar()

  if (themeModeUnsubscribe) {
    themeModeUnsubscribe()
    themeModeUnsubscribe = null
  }

  detachScrollListener()

  prevDoc = null
  nextDoc = null
  isLoading = false
  replaceCurrentTab = false
  ctx = null
  state = { isVisible: false }
  autoHideEnabled = false
  hiddenByScroll = false
  lastScrollTopForAutoHide = null
  currentBottomDistance = 20
}
