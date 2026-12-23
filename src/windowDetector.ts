import { logger } from '@/utils/logger'
import { t } from './i18n/runtime'
import { isMobileDevice, pluginInstance, setPluginInstance, showPopupSelectDialog, processTemplateVariables, getToolbarAvailableWidth, getButtonWidth, getButtonDisplayName, showTemplateContextMenu } from './toolbarManager';
import * as Notify from './notification';
import { createQuickNoteInputArea, insertTextIntoQuickNoteDialog, type QuickNoteInputHandle } from './quickNote/inputArea';
import { resolveQuickNoteInputFormat } from './quickNote/resolveFormat';
import { getQuickNoteFontSize } from './quickNote/fontSize';
import { saveQuickNoteContent } from './quickNote/saveContent';
import { destroyActiveQuickNoteInput, getActiveQuickNoteInput, setActiveQuickNoteInput } from './quickNote/session';
import {
  getDesktopQuickNoteCaptureSettings,
  isDesktopQuickNoteOverflowToolbarEnabled,
  minimizeSiyuanMainWindow,
  pasteClipboardIntoQuickNoteInput,
} from './quickNote/desktopCapture';
import {
  shouldUseQuickNoteFloatWindow,
  toggleQuickNoteFloatWindow,
  getQuickNoteFloatSaveTarget,
  isQuickNoteFloatWindowOpen,
  type QuickNoteFloatSaveResult,
} from './quickNote/quickNoteFloatWindow';
import {
  shouldUseDesktopQuickNoteBlockWindow,
  toggleDesktopQuickNoteBlockWindow,
  getQuickNoteBlockWindowTarget,
  getQuickNoteBlockDraftBlockId,
  isQuickNoteBlockWindowOpen,
} from './quickNote/quickNoteBlockWindow';
import { resolveQuickNoteTargetConfig, type QuickNoteTargetConfig } from './quickNote/targetConfig';
import { createQuoteOverlay } from './quickNote/quoteOverlay';
import { pickAndInsertImages, installImagePasteHandler, preSaveBlockCursor, clearPreSavedBlockCursor, hasQuickNoteBlockCursor } from './quickNote/imageInsert';
import { pickSingleImageFile, runImagePromptImportWithFile } from './quickNote/imageImport';
import { fetchSyncPost, showMessage } from 'siyuan';
import { lucideToSvg } from './utils/lucideHelper';

export type QuickNoteOpenSource = 'auto' | 'button' | 'globalHotkey';

// 存储当前的事件监听器，以便可以移除
let visibilityChangeListener: (() => void) | null = null;

// 记录最后显示弹窗的时间戳（用于简单防抖）
let lastDialogShowTime = 0;
// 弹窗关闭后的冷却时间（3秒内不重复弹）
const DIALOG_COOLDOWN_MS = 3000;
// 弹窗显示后的防抖时间（3秒内不重复触发）
const DIALOG_SHOW_DEBOUNCE_MS = 3000;

// 存储弹窗相关的定时器 ID，用于清理
let dialogFocusTimer: ReturnType<typeof setTimeout> | null = null;
let dialogBuiltinCloseTimer: ReturnType<typeof setTimeout> | null = null;

// 弹窗保护机制：防止刚显示的弹窗被立即关闭
let dialogOpenTime = 0;
// 弹窗显示后的保护期（毫秒），保护期内不会被后台事件自动关闭
const DIALOG_PROTECTION_MS = 500;

// 记录弹窗当前是否正在显示（防止重复弹出）
let isNoteDialogShowing = false;
// 页面内一键记事弹窗（手机 / 旧版桌面）打开时冻结的保存目标，「再次点击按钮 → 打开目标文档」用
let activeInPageDialogTarget: QuickNoteTargetConfig | null = null;
// 图片记事模式：在一键记事弹窗内点击 ⑧ 后进入，只允许输入 / 取消 / 发送；
// ⑧ 高亮保持生效，发送时选图并按模板写入日记底部。dialog 关闭时清空。
let imagePromptMode: {
  dialog: HTMLElement
  buttonConfig: any
  activeButton: HTMLElement | null
  busy: boolean
} | null = null;
let isQuickNoteDialogMinimized = false;
// 弹窗正在异步创建中（createQuickNoteInputArea 完成前 DOM 尚未挂载）
let isNoteDialogOpening = false;
// 记录切后台时输入框是否正有焦点（用于切回前台时决定是否恢复输入法）
let wasQuickNoteInputFocused = false;
// 自动触发时弹窗在后台创建，标记需要初始聚焦（等切回前台时执行）
let needsInitialFocus = false;
// 切后台时保存的光标位置（用于切回后恢复）
let savedCursorPos: { start: number; end: number } | null = null;
let savedBlockRange: Range | null = null;

// 高度变化检测定时器 ID（已弃用，保留用于向后兼容清理）
let heightCheckTimer: ReturnType<typeof setInterval> | null = null;

// 金句占位 overlay 清理句柄
let quoteOverlayCleanup: (() => void) | null = null;

// 图片粘贴处理器清理句柄
let pasteCleanup: (() => void) | null = null;

// 叶归Lifelog 模式状态
let isLifelogMode = false;
let lifelogSelectedCategory = '';
let lifelogNotebookId = '';
let lifelogCategories: string[] = [];
let lifelogToolbarContainer: HTMLElement | null = null;
let pendingLifelogConfig: any = null;
let lifelogIndentBtns: HTMLElement[] = [];
let lifelogDialogTitle: HTMLHeadingElement | null = null;

function isQuickNoteToggleSource(source: QuickNoteOpenSource): boolean {
  return source === 'button' || source === 'globalHotkey';
}

function setupDesktopCaptureInteraction(
  dialog: HTMLElement,
  inputHandle: QuickNoteInputHandle,
  saveBtn: HTMLButtonElement,
  cancelBtn: HTMLButtonElement,
): void {
  const focusInput = () => inputHandle.focus();
  if (dialogFocusTimer) {
    clearTimeout(dialogFocusTimer);
  }
  dialogFocusTimer = setTimeout(() => {
    focusInput();
    dialogFocusTimer = null;
  }, 100);

  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelBtn.click();
    }
  });

  if (inputHandle.isPlainTextarea()) {
    const textarea = inputHandle.element.querySelector('textarea') as HTMLTextAreaElement | null;
    if (!textarea) return;
    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        saveBtn.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelBtn.click();
      }
    });
  }
}

/**
 * 检测思源当前是否为暗黑模式。
 * 
 * 策略：
 * 1. 先通过 CSS 变量 --b3-theme-background 的亮度判断思源实际使用的主题
 *    （用户可能在系统深色下强制切到明亮，此方式能正确反映思源本体的外观）
 * 2. 若 CSS 变量无法解析，再回退到系统偏好
 *    （部分 WebView 在系统深色时会对白色元素做颜色反转，回退可兜底）
 */
function isSiyuanDarkMode(): boolean {
  const style = getComputedStyle(document.documentElement);
  const bg = style.getPropertyValue('--b3-theme-background').trim();
  if (bg.startsWith('#')) {
    const r = parseInt(bg.slice(1, 3), 16);
    const g = parseInt(bg.slice(3, 5), 16);
    const b = parseInt(bg.slice(5, 7), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 < 128;
  }
  if (bg.startsWith('rgb')) {
    const match = bg.match(/(\d+)/g);
    if (match && match.length >= 3) {
      return (parseInt(match[0]) * 299 + parseInt(match[1]) * 587 + parseInt(match[2]) * 114) / 1000 < 128;
    }
  }
  // 回退：系统偏好（WebView 颜色反转场景兜底）
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return true;
  }
  return false;
}

/**
 * 检查应用是否在前台
 * 使用 Page Visibility API 检测应用是否可见
 */
function isAppInForeground(): boolean {
  return !document.hidden;  // 如果 document.hidden 为 false，说明在前台
}

/**
 * 显示小窗模式提示
 * 当检测到从后台切换到前台时显示全屏居中提示
 */
async function showSmallWindowTip() {
  // 检查是否禁用了自定义按钮（恢复原始状态），如果是则不显示一键记事弹窗
  const tempPlugin = (window as any).__pluginInstance;
  let disableCustomButtons = false;
  
  if (tempPlugin?.mobileFeatureConfig) {
    // 优先检查临时配置（按钮触发时设置的）
    disableCustomButtons = tempPlugin.mobileFeatureConfig.disableCustomButtons || false;
  } else {
    // 使用全局配置
    disableCustomButtons = pluginInstance?.mobileFeatureConfig?.disableCustomButtons || false;
  }
  
  if (disableCustomButtons) {
    return;
  }

  // 检查是否已经有弹窗存在
  const existingTip = document.querySelector('#small-window-tip-dialog');
  if (existingTip) {
    existingTip.remove();
  }

  // 优先使用临时配置（按钮触发时设置的），否则使用全局配置
  const isFromButton = !!(tempPlugin?.mobileFeatureConfig?.__quickNoteButtonTrigger);
  const { notebookId, documentId, saveType, insertPosition } = resolveQuickNoteTargetConfig(isFromButton);

  await showSiyuanEditorDialog(
    notebookId,
    documentId,
    saveType,
    insertPosition,
    isFromButton ? 'button' : 'auto',
  );
}

async function toggleMinimizeQuickNoteDialog(dialog: HTMLElement): Promise<void> {
  if (isQuickNoteDialogMinimized) {
    dialog.style.display = '';
    isQuickNoteDialogMinimized = false;
    isNoteDialogShowing = true;
    try {
      getActiveQuickNoteInput()?.focus();
    } catch {
      // ignore
    }
    return;
  }
  dialog.style.display = 'none';
  isQuickNoteDialogMinimized = true;
}

async function toggleCloseQuickNoteDialog(dialog: HTMLElement): Promise<void> {
  const isMobileDialog = dialog.id === 'quick-note-dialog';
  await teardownQuickNoteDialog(dialog, isMobileDialog);
  lastDialogShowTime = Date.now();
}

// 思源原生编辑器弹窗（路由函数）
async function showSiyuanEditorDialog(
  notebookId: string,
  documentId?: string,
  saveType: 'daily' | 'document' = 'daily',
  insertPosition: 'top' | 'bottom' = 'bottom',
  source: QuickNoteOpenSource = 'auto',
) {
  const existingDialog = getQuickNoteDialogElement();
  if (existingDialog) {
    if (isQuickNoteToggleSource(source)) {
      await toggleMinimizeQuickNoteDialog(existingDialog);
    }
    return;
  }

  if (isNoteDialogOpening) {
    return;
  }

  isNoteDialogOpening = true;
  try {
    // 记录本次弹窗绑定的目标，供「再次点击按钮 → 打开目标文档」使用
    activeInPageDialogTarget = { notebookId, documentId: documentId || '', saveType, insertPosition };
    if (isMobileDevice()) {
      const isFromButton = source === 'button';
      await showNoteInputDialogMobile(notebookId, documentId, saveType, insertPosition, isFromButton);
    } else {
      await showNoteInputDialogDesktop(notebookId, documentId, saveType, insertPosition, source);
    }
  } finally {
    isNoteDialogOpening = false;
  }
}

async function runQuickNoteSave(
  inputHandle: QuickNoteInputHandle,
  notebookId: string,
  documentId: string | undefined,
  saveType: 'daily' | 'document',
  insertPosition: 'top' | 'bottom',
  isFromButton: boolean,
): Promise<boolean> {
  const payload = await inputHandle.getContent();
  if (!payload) return false;

  if (saveType === 'document' && !documentId) {
    const tipPrefix = isFromButton
      ? t('quickNote.settingsSource.button', undefined, '【按钮】')
      : t('quickNote.settingsSource.autoCapture', undefined, '【自启动一键记事】');
    alert(t('quickNote.configureDocumentInSource', { source: tipPrefix }, `⚠️ 请先在${tipPrefix}设置中，配置文档ID`));
    return false;
  }
  if (saveType === 'daily' && !notebookId) {
    const tipPrefix = isFromButton
      ? t('quickNote.settingsSource.button', undefined, '【按钮】')
      : t('quickNote.settingsSource.autoCapture', undefined, '【自启动一键记事】');
    alert(t('quickNote.configureNotebookInSource', { source: tipPrefix }, `⚠️ 请先在${tipPrefix}设置中，配置笔记本ID`));
    return false;
  }

  try {
    let ok = false;
    if (payload.format === 'block' && inputHandle.saveToTarget) {
      ok = await inputHandle.saveToTarget();
    } else {
      ok = await saveQuickNoteContent(payload, {
        saveType,
        notebookId,
        documentId,
        insertPosition,
      });
    }
    if (!ok) {
      alert(t('quickNote.saveFailedRetry', undefined, '保存失败，请重试'));
    }
    return ok;
  } catch {
    alert(t('quickNote.noteSaveFailedRetry', undefined, '记事保存失败，请重试'));
    return false;
  }
}

async function cancelQuickNoteDialog(inputHandle: QuickNoteInputHandle | null): Promise<void> {
  if (inputHandle?.cancelDraft) {
    await inputHandle.cancelDraft();
  }
}

function getQuickNoteDialogElement(): HTMLElement | null {
  return document.getElementById('quick-note-dialog')
    ?? document.getElementById('quick-note-dialog-desktop');
}

/** 当前已打开（含最小化/隐藏）的一键记事弹窗及其保存目标；没有则返回 null */
export function getOpenQuickNotePopup(): { target: QuickNoteTargetConfig | null } | null {
  if (isQuickNoteBlockWindowOpen()) {
    return { target: getQuickNoteBlockWindowTarget() }
  }
  if (isQuickNoteFloatWindowOpen()) {
    // 预创建但从未打开过的悬浮窗（无目标快照）不算已有弹窗
    const target = getQuickNoteFloatSaveTarget()
    if (target) return { target }
  }
  if (getQuickNoteDialogElement()) {
    return { target: activeInPageDialogTarget }
  }
  return null
}

/**
 * 当前一键记事弹窗对应的文档 ID（用于「在思源打开当前文档」）。
 * - 文档模式（含「跟随当前文档」/ 固定文档）：直接取弹窗保存目标快照的 documentId
 * - 日记/笔记本模式（或插件重载后目标快照丢失）：用弹窗里的草稿块反查所属文档（即今天这篇日记）
 */
export async function resolveOpenQuickNoteDocumentId(): Promise<string> {
  const openPopup = getOpenQuickNotePopup()
  if (!openPopup) return ''
  if (openPopup.target?.documentId) return openPopup.target.documentId

  const draftBlockId = getQuickNoteBlockDraftBlockId()
  if (draftBlockId) {
    try {
      const resp: any = await fetchSyncPost('/api/block/getBlockInfo', { id: draftBlockId })
      if (resp?.code === 0 && resp?.data?.rootID) return String(resp.data.rootID)
    } catch (error) {
      logger.warn('[QuickNote] 反查草稿块所属文档失败:', error)
    }
  }
  return ''
}

function cleanupQuickNoteDialogStyles(): void {
  const styleIds = ['quick-note-textarea-scrollbar-style', 'quick-note-buttons-scrollbar-style'];
  styleIds.forEach((id) => {
    document.getElementById(id)?.remove();
  });
}

async function teardownQuickNoteDialog(dialog: HTMLElement, closeMobile: boolean): Promise<void> {
  try {
    await cancelQuickNoteDialog(getActiveQuickNoteInput());
  } catch {
    // 确保弹窗 DOM 仍能被移除
  }
  try {
    destroyActiveQuickNoteInput();
  } catch {
    // 确保弹窗 DOM 仍能被移除
  }
  if (closeMobile) {
    cleanupQuickNoteDialogStyles();
  }
  if (closeMobile || dialog.id === 'quick-note-dialog-desktop') {
    cleanupQuickNoteOverflowToolbarLayers();
  }
  // 先移除整个弹窗（含金句 overlay），视觉上同时消失
  dialog.remove();
  // 弹窗移除后再清理金句 overlay 的事件监听器（DOM 已不在文档中，不影响视觉）
  if (quoteOverlayCleanup) {
    quoteOverlayCleanup()
    quoteOverlayCleanup = null
  }
  // 清理图片粘贴处理器
  if (pasteCleanup) {
    try { pasteCleanup() } catch (e) { /* ignore */ }
    pasteCleanup = null
  }
  // 清除预存的光标引用（防止持有已分离的编辑器 DOM）
  clearPreSavedBlockCursor()
  isNoteDialogShowing = false;
  isQuickNoteDialogMinimized = false;
  activeInPageDialogTarget = null;
  imagePromptMode = null;
  needsInitialFocus = false;
  wasQuickNoteInputFocused = false;
  savedCursorPos = null;
  savedBlockRange = null;
  isLifelogMode = false;
  lifelogSelectedCategory = '';
  lifelogNotebookId = '';
  lifelogCategories = [];
  lifelogToolbarContainer = null;
  pendingLifelogConfig = null;
  lifelogDialogTitle = null;
  lifelogIndentBtns = [];
}

/**
 * 图片记事发送后的快速关闭：同步失焦 + 移除弹窗 DOM，避免等待草稿清理时输入法短暂回弹。
 * 草稿块删除与编辑器销毁放到后台异步完成。
 */
function closeQuickNoteDialogForImagePrompt(dialog: HTMLElement, handle: QuickNoteInputHandle | null): void {
  try {
    const active = document.activeElement as HTMLElement | null
    if (active && typeof active.blur === 'function') active.blur()
  } catch { /* ignore */ }
  const closeMobile = dialog.id === 'quick-note-dialog'
  dialog.style.display = 'none'
  dialog.remove()
  if (closeMobile) {
    cleanupQuickNoteDialogStyles()
  }
  if (closeMobile || dialog.id === 'quick-note-dialog-desktop') {
    cleanupQuickNoteOverflowToolbarLayers()
  }
  if (quoteOverlayCleanup) {
    quoteOverlayCleanup()
    quoteOverlayCleanup = null
  }
  if (pasteCleanup) {
    try { pasteCleanup() } catch { /* ignore */ }
    pasteCleanup = null
  }
  clearPreSavedBlockCursor()
  isNoteDialogShowing = false
  isQuickNoteDialogMinimized = false
  activeInPageDialogTarget = null
  imagePromptMode = null
  needsInitialFocus = false
  wasQuickNoteInputFocused = false
  savedCursorPos = null
  savedBlockRange = null
  isLifelogMode = false
  lifelogSelectedCategory = ''
  lifelogNotebookId = ''
  lifelogCategories = []
  lifelogToolbarContainer = null
  pendingLifelogConfig = null
  lifelogDialogTitle = null
  lifelogIndentBtns = []

  // 后台清理：先删草稿块（内部会同步标记 isDestroying），完成后再销毁编辑器
  ;(async () => {
    try {
      await cancelQuickNoteDialog(handle)
    } catch { /* ignore */ }
    try {
      handle?.destroy()
    } catch { /* ignore */ }
    if (getActiveQuickNoteInput() === handle) {
      setActiveQuickNoteInput(null)
    }
  })()
}

// === 电脑端专用弹窗 ===
async function showNoteInputDialogDesktop(
  notebookId: string,
  documentId?: string,
  saveType: 'daily' | 'document' = 'daily',
  insertPosition: 'top' | 'bottom' = 'bottom',
  source: QuickNoteOpenSource = 'auto',
) {
  const isFromButton = source === 'button';
  const inputFormat = resolveQuickNoteInputFormat(isFromButton);
  // 块格式需思源内 Protyle，不用居中捕获小窗（高度不足）；纯文本按钮仍用捕获居中 UI
  const captureMode = (source === 'button' || source === 'globalHotkey') && inputFormat !== 'block';
  const captureSettings = getDesktopQuickNoteCaptureSettings();
  const useQuickNoteOverflowSplit = !captureMode && isDesktopQuickNoteOverflowToolbarEnabled();
  const showQuickNoteToolbar = !captureMode;

  // 检查是否在防抖时间内
  const timeSinceLastShow = Date.now() - lastDialogShowTime;
  if (timeSinceLastShow < DIALOG_SHOW_DEBOUNCE_MS && source === 'auto') {
    return;
  }

  isNoteDialogShowing = true;
  lastDialogShowTime = Date.now();

  const isDark = isSiyuanDarkMode();

  const dialog = document.createElement('div');
  dialog.id = 'quick-note-dialog-desktop';
  dialog.tabIndex = -1;
  dialog.style.cssText = captureMode ? `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(0, 0, 0, 0.48);
    z-index: 2147483647;
    pointer-events: auto;
  ` : `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: ${isDark ? 'rgba(0, 0, 0, 0.7)' : 'transparent'};
    z-index: 2147483647;
    pointer-events: ${isDark ? 'auto' : 'none'};
  `;

  const content = document.createElement('div');
  content.tabIndex = -1;
  content.style.cssText = captureMode ? `
    background: ${isDark ? '#1e1e1e' : 'white'};
    border-radius: 12px;
    padding: 10px 10px 8px;
    width: min(200px, 92vw);
    max-width: 200px;
    height: auto;
    max-height: min(200px, 42vh);
    box-shadow: ${isDark ? '0 16px 48px rgba(0, 0, 0, 0.55)' : '0 16px 48px rgba(0, 0, 0, 0.18)'};
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: fixed;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    pointer-events: auto;
    border: 1px solid ${isDark ? '#404040' : 'rgba(0, 0, 0, 0.08)'};
  ` : `
    background: ${isDark ? '#1e1e1e' : 'white'};
    border-radius: 12px;
    padding: 24px;
    width: 320px;
    max-width: 320px;
    height: 80vh;
    box-shadow: ${isDark ? '0 10px 40px rgba(0, 0, 0, 0.5)' : '0 10px 40px rgba(0, 0, 0, 0.3)'};
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: fixed;
    right: 40px;
    top: 57%;
    transform: translateY(-50%);
    pointer-events: auto;
    border: 1px solid ${isDark ? '#404040' : 'transparent'};
  `;

  const title = document.createElement('h2');
  title.textContent = captureMode
    ? (documentId ? t('quickNote.title.append', undefined, '⚡ 追加') : t('quickNote.title.note', undefined, '⚡ 记事'))
    : (documentId ? t('quickNote.title.document', undefined, '📒 文档记事') : t('quickNote.title.daily', undefined, '📒 日记记事'));
  title.style.cssText = captureMode ? `
    margin: 0 0 6px 0;
    color: ${isDark ? '#e0e0e0' : '#333'};
    font-size: 13px;
    text-align: center;
    font-weight: 600;
  ` : `
    margin: 0 0 20px 0;
    color: ${isDark ? '#e0e0e0' : '#333'};
    font-size: 20px;
    text-align: center;
    font-weight: 600;
  `;

  const fontSize = getQuickNoteFontSize(true);

  const noteSection = document.createElement('div');
  noteSection.style.cssText = captureMode
    ? 'flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 72px; max-height: calc(52vh - 120px);'
    : inputFormat === 'block'
      ? 'flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 240px;'
      : 'flex: 1; display: flex; flex-direction: column; overflow: hidden; min-height: 32px;';

  const inputHandle = await createQuickNoteInputArea({
    format: inputFormat,
    isMobile: false,
    isDark,
    compact: captureMode,
    fontSize,
    placeholder: documentId
      ? t('quickNote.placeholder.appendDocument', undefined, '请输入要追加到文档的内容...')
      : t('quickNote.placeholder.daily', undefined, '请输入您的日记内容...'),
    saveTarget: inputFormat === 'block'
      ? { saveType, notebookId, documentId, insertPosition }
      : undefined,
  });
  setActiveQuickNoteInput(inputHandle);
  noteSection.appendChild(inputHandle.element);

  // 安装图片粘贴处理器
  try {
    pasteCleanup?.()
    pasteCleanup = installImagePasteHandler(inputHandle)
  } catch (e) {
    logger.warn('[QuickNote] 安装粘贴处理器失败:', e)
  }

  const hint = document.createElement('div');
  hint.style.cssText = `
    font-size: 12px;
    color: ${isDark ? '#888' : '#666'};
    margin-top: 8px;
    text-align: center;
  `;
  if (inputHandle.isPlainTextarea()) {
    hint.innerHTML = captureMode
      ? ''
      : t('quickNote.keyboardHintHtml', undefined, '💡 <kbd>Shift+Enter</kbd> 发送 · <kbd>Enter</kbd> 换行 · <kbd>Esc</kbd> 取消');
  } else {
    hint.innerHTML = captureMode
      ? ''
      : '';
    if (!captureMode) {
      hint.style.display = 'none';
    }
  }
  if (captureMode) {
    hint.style.display = 'none';
  }

  const buttonContainer = document.createElement('div');
  buttonContainer.className = 'buttons-container';
  buttonContainer.style.cssText = captureMode ? `
    display: flex;
    gap: 6px;
    justify-content: center;
    margin-top: 8px;
  ` : `
    display: flex;
    gap: 12px;
    justify-content: center;
    margin-top: 20px;
  `;

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = t('quickNote.cancel', undefined, '取消');
  cancelBtn.className = 'b3-button b3-button--outline';
  cancelBtn.dataset.quickNoteAction = 'cancel';
  cancelBtn.style.cssText = captureMode ? `
    flex: 1;
    padding: 5px 8px;
    font-size: 12px;
    border-radius: 6px;
    cursor: pointer;
  ` : `
    padding: 10px 24px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
  `;
  cancelBtn.onclick = async () => {
    const hasContent = await inputHandle.getContent()
    if (hasContent) {
      if (!confirm(t('quickNote.confirmDiscard', undefined, '当前内容尚未保存，确定要取消吗？'))) return
    }
    await teardownQuickNoteDialog(dialog, false);
  };

  const saveBtn = document.createElement('button');
  saveBtn.textContent = t('quickNote.send', undefined, '发送');
  saveBtn.className = 'b3-button b3-button--primary';
  saveBtn.dataset.quickNoteAction = 'send';
  saveBtn.style.cssText = captureMode ? `
    flex: 1;
    padding: 5px 8px;
    font-size: 12px;
    border-radius: 6px;
    cursor: pointer;
    background: ${isDark ? '#2E7BBF' : '#3b82f6'};
    color: white;
    border: none;
  ` : `
    padding: 10px 24px;
    font-size: 14px;
    border-radius: 6px;
    cursor: pointer;
    background: ${isDark ? '#2E7BBF' : '#3b82f6'};
    color: white;
    border: none;
  `;
  saveBtn.onclick = async () => {
    if (imagePromptMode && imagePromptMode.dialog === dialog) {
      await handleImagePromptSend();
      return;
    }
    try {
      const success = await runQuickNoteSave(
        inputHandle,
        notebookId,
        documentId,
        saveType,
        insertPosition,
        isFromButton,
      );
      if (success) {
        await Promise.resolve(inputHandle.clearAfterSave());
        inputHandle.focus();
        showSuccessMessage(saveType === 'document'
          ? t('quickNote.savedToDocument', undefined, '✅ 内容已追加到文档')
          : t('quickNote.saved', undefined, '✅ 记事已保存'));
        if (captureMode && captureSettings.minimizeAfterSend) {
          minimizeSiyuanMainWindow();
        }
      }
    } catch {
      alert(t('quickNote.noteSaveFailedRetry', undefined, '记事保存失败，请重试'));
    }
  };

  buttonContainer.appendChild(cancelBtn);
  buttonContainer.appendChild(saveBtn);

  content.appendChild(title);
  content.appendChild(noteSection);
  if (showQuickNoteToolbar) {
    const toolbarSection = document.createElement('div');
    toolbarSection.className = 'quick-note-desktop-toolbar-section';
    toolbarSection.style.cssText = `
      min-height: 36px;
      max-height: 28vh;
      overflow-y: auto;
      overflow-x: hidden;
      margin-top: 8px;
    `;
    copyDesktopQuickNoteToolbarButtons(toolbarSection, useQuickNoteOverflowSplit);
    content.appendChild(toolbarSection);
  }
  content.appendChild(hint);
  content.appendChild(buttonContainer);
  dialog.appendChild(content);
  document.body.appendChild(dialog);

  if (useQuickNoteOverflowSplit) {
    setTimeout(() => preOpenHiddenQuickNoteOverflowToolbar('desktop'), 100);
  }

  if (captureMode) {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) {
        void teardownQuickNoteDialog(dialog, false);
      }
    });
    content.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }

  dialogOpenTime = Date.now();
  lastDialogShowTime = Date.now();

  if (captureMode) {
    setupDesktopCaptureInteraction(dialog, inputHandle, saveBtn, cancelBtn);
    if (captureSettings.pasteClipboardOnOpen) {
      await pasteClipboardIntoQuickNoteInput(inputHandle);
      inputHandle.focus();
    }
  } else if (isFromButton && inputHandle.isPlainTextarea()) {
    const textarea = inputHandle.element.querySelector('textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      if (dialogFocusTimer) {
        clearTimeout(dialogFocusTimer);
      }
      dialogFocusTimer = setTimeout(() => {
        textarea.focus();
        textarea.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            saveBtn.click();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelBtn.click();
          }
        });
        dialogFocusTimer = null;
      }, 100);
    }
  }
}

// === 移动端专用弹窗 ===
async function showNoteInputDialogMobile(notebookId: string, documentId?: string, saveType: 'daily' | 'document' = 'daily', insertPosition: 'top' | 'bottom' = 'bottom', isFromButton: boolean = false) {
  // 注意：防抖检查已在 handleVisibilityChange() 中完成，这里不需要重复检查

  // 标记弹窗正在显示
  isNoteDialogShowing = true;
  lastDialogShowTime = Date.now();

  // 获取样式配置
  const styleConfig = pluginInstance?.mobileFeatureConfig?.quickNoteStyle || 'apple';
  const isAppleStyle = styleConfig === 'apple';

  // 检测暗黑模式
  const isDark = isSiyuanDarkMode();

  // 创建美化版记事输入弹窗
  const dialog = document.createElement('div');
  dialog.id = 'quick-note-dialog';
  // 防止遮罩层获取焦点
  dialog.tabIndex = -1;
  dialog.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: ${isDark ? 'rgba(0, 0, 0, 1)' : 'rgba(128, 128, 128, 1)'};
    z-index: 2147483647;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 40px;
  `;

  const content = document.createElement('div');
  // 防止内容容器获取焦点
  content.tabIndex = -1;
  content.style.cssText = isAppleStyle ? `
    background: ${isDark ? '#1e1e1e' : 'white'};
    border-radius: 14px;
    padding: 20px;
    width: 90%;
    max-width: 500px;
    height: calc(100% - 110px);
    box-shadow: ${isDark ? '0 20px 40px rgba(0, 0, 0, 0.5)' : '0 20px 40px rgba(0, 0, 0, 0.15)'};
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid ${isDark ? '#404040' : 'transparent'};
  ` : `
    background: ${isDark ? '#1e1e1e' : 'white'};
    border-radius: 12px;
    padding: 24px;
    width: 90%;
    max-width: 500px;
    height: calc(100% - 110px);
    box-shadow: ${isDark ? '0 10px 30px rgba(0, 0, 0, 0.5)' : '0 10px 30px rgba(0, 0, 0, 0.3)'};
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid ${isDark ? '#404040' : 'transparent'};
  `;

  const title = document.createElement('h2');
  const cfg = pendingLifelogConfig;
  if (cfg) {
    title.textContent = '📒 LifeLog';
  } else {
    title.textContent = isAppleStyle
      ? (documentId ? t('quickNote.title.documentPlain', undefined, '文档记事') : t('quickNote.title.dailyPlain', undefined, '日记记事'))
      : (documentId ? t('quickNote.title.document', undefined, '📒 文档记事') : t('quickNote.title.daily', undefined, '📒 日记记事'));
  }
  lifelogDialogTitle = title;
  title.style.cssText = isAppleStyle ? `
    margin: 0 0 16px 0;
    color: ${isDark ? '#e0e0e0' : '#000'};
    font-size: 17px;
    font-weight: 600;
    text-align: center;
    letter-spacing: -0.3px;
  ` : `
    margin: 0 0 16px 0;
    color: ${isDark ? '#e0e0e0' : '#333'};
    font-size: 20px;
    text-align: center;
  `;

  // 创建上下分栏容器
  const mainContainer = document.createElement('div');
  mainContainer.style.cssText = `
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  `;

  // 上半部分：记事输入区域
  const noteSection = document.createElement('div');
  noteSection.style.cssText = `
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    margin-bottom: 16px;
    min-height: 32px;  /* 至少保留一行输入空间 */
  `;

  let inputFormat = resolveQuickNoteInputFormat(isFromButton);
  // Lifelog 模式强制纯文本
  if (pendingLifelogConfig) inputFormat = 'plain';
  const fontSize = getQuickNoteFontSize(true);
  const placeholder = documentId
    ? (isAppleStyle
      ? t('quickNote.placeholder.appendDocumentShort', undefined, '追加到文档')
      : t('quickNote.placeholder.appendDocument', undefined, '请输入要追加到文档的内容...'))
    : (isAppleStyle ? '' : t('quickNote.placeholder.daily', undefined, '请输入您的日记内容...'));

  const inputHandle = await createQuickNoteInputArea({
    format: inputFormat,
    isMobile: true,
    isDark,
    isAppleStyle,
    fontSize,
    placeholder,
    saveTarget: inputFormat === 'block'
      ? { saveType, notebookId, documentId, insertPosition }
      : undefined,
  });
  setActiveQuickNoteInput(inputHandle);
  noteSection.appendChild(inputHandle.element);

  // 安装图片粘贴处理器
  try {
    pasteCleanup?.()
    pasteCleanup = installImagePasteHandler(inputHandle)
  } catch (e) {
    logger.warn('[QuickNote] 安装粘贴处理器失败:', e)
  }

  // 金句占位 overlay（输入法未打开 + 空输入时随机展示文档段落）
  quoteOverlayCleanup?.()
  quoteOverlayCleanup = null
  const quoteHandle = await createQuoteOverlay(noteSection, inputHandle, isDark)
  if (quoteHandle) {
    quoteOverlayCleanup = quoteHandle.cleanup
  }

  if (inputHandle.isPlainTextarea()) {
    const textareaStyleId = 'quick-note-textarea-scrollbar-style';
    if (!document.getElementById(textareaStyleId)) {
      const scrollbarStyle = document.createElement('style');
      scrollbarStyle.id = textareaStyleId;
      scrollbarStyle.textContent = `
        #quick-note-dialog textarea::-webkit-scrollbar {
          width: 8px;
        }
        #quick-note-dialog textarea::-webkit-scrollbar-track {
          background: ${isDark ? '#2a2a2a' : '#f1f1f1'};
          border-radius: 4px;
        }
        #quick-note-dialog textarea::-webkit-scrollbar-thumb {
          background: ${isDark ? '#555' : '#888'};
          border-radius: 4px;
        }
        #quick-note-dialog textarea::-webkit-scrollbar-thumb:hover {
          background: ${isDark ? '#777' : '#555'};
        }
      `;
      document.head.appendChild(scrollbarStyle);
    }
  }

  // 下半部分：工具栏按钮区域
  const toolbarSection = document.createElement('div');
  toolbarSection.style.cssText = `
    min-height: 40px;
    max-height: 50vh;  /* 按钮区域最大高度，超出可滚动 */
    overflow-y: auto;
    overflow-x: hidden;
  `;

  const toolbarTitle = document.createElement('div');
  //toolbarTitle.textContent = '🧰 工具栏按钮';
  toolbarTitle.style.cssText = `
    font-size: 12px;
    font-weight: 600;
    color: ${isDark ? '#888' : '#666'};
    margin-bottom: 8px;
    text-align: center;
  `;
  toolbarSection.appendChild(toolbarTitle);

  // 创建工具栏按钮容器
  const toolbarContainer = document.createElement('div');
  toolbarContainer.style.cssText = `
    display: block;
    margin: 0 -16px;
    padding: 0 8px;
  `;
  toolbarSection.appendChild(toolbarContainer);
  lifelogToolbarContainer = toolbarContainer;

  if (cfg) {
    // Lifelog 模式：直接创建分类按钮，跳过复制工具栏
    const categories = cfg.lifeLogCategories || ['学习', '工作', '生活'];
    lifelogNotebookId = cfg.lifeLogNotebookId || '';
    lifelogCategories = categories;
    lifelogSelectedCategory = categories[0];
    isLifelogMode = true;
    const normalBg = isDark ? '#333' : '#f2f2f7';
    const normalColor = isDark ? '#e0e0e0' : '#333';
    const activeBg = isDark ? '#4da3ff' : '#007aff';
    const catFontSize = cfg.lifeLogCatFontSize ?? 14;
    const catPadding = cfg.lifeLogCatPadding ?? 8;
    toolbarContainer.style.cssText = `
      display: flex; flex-wrap: wrap; gap: 8px;
      justify-content: center; align-items: center;
      padding: 4px 0;
    `;
    categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.textContent = cat;
      const isActive = cat === lifelogSelectedCategory;
      btn.style.cssText = `
        font-size: ${catFontSize}px; padding: ${catPadding}px ${catPadding * 2}px;
        background: ${isActive ? activeBg : normalBg};
        color: ${isActive ? 'white' : normalColor};
        border: none; border-radius: 16px;
        cursor: pointer;
        transition: background 0.15s, color 0.15s;
      `;
      btn.tabIndex = -1;
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('touchstart', (e) => e.preventDefault(), { passive: true });
      btn.onclick = () => {
        lifelogSelectedCategory = cat;
        toolbarContainer.querySelectorAll('.tc-lifelog-cat').forEach((b) => {
          const el = b as HTMLElement;
          el.style.background = normalBg;
          el.style.color = normalColor;
        });
        btn.style.background = activeBg;
        btn.style.color = 'white';
      };
      btn.classList.add('tc-lifelog-cat');
      toolbarContainer.appendChild(btn);
    });
  } else {
    // 正常模式：复制底部工具栏按钮
    copyBottomToolbarButtons(toolbarContainer);
  }

  mainContainer.appendChild(noteSection);
  mainContainer.appendChild(toolbarSection);

  const buttonContainer = document.createElement('div');
  buttonContainer.style.cssText = `
    display: flex;
    gap: 12px;
    justify-content: space-between;
    margin-top: 16px;
    padding: 0 16px;
  `;

  const saveBtn = document.createElement('button');
  saveBtn.textContent = t('quickNote.send', undefined, '发送');
  saveBtn.dataset.quickNoteAction = 'send';
  saveBtn.style.cssText = `
    font-size: 17px;
    letter-spacing: 0.5px;
    padding: 10px 24px;
    background: ${isDark ? '#2E7BBF' : (isAppleStyle ? '#007AFF' : '#3b82f6')};
    color: white;
    border: none;
    border-radius: 10px;
    font-weight: 500;
    cursor: pointer;
  `;
  // 防止按钮获取焦点，保持输入法不关闭
  saveBtn.tabIndex = -1;
  // 阻止 mousedown 导致的焦点转移
  saveBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  saveBtn.onclick = async () => {
    if (imagePromptMode && imagePromptMode.dialog === dialog) {
      await handleImagePromptSend();
      return;
    }
    try {
      // Lifelog 模式：格式化为 HH:MM 分类：内容，写入每日笔记
      if (isLifelogMode) {
        const handle = getActiveQuickNoteInput();
        const ta = handle?.element.querySelector('textarea') as HTMLTextAreaElement | null;
        const text = ta?.value.trim() || '';
        if (!text) return;
        const now = new Date();
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const content = `${hours}:${minutes} ${lifelogSelectedCategory}：${text}\n`;
        const ok = await saveLifelogContent(lifelogNotebookId, content);
        if (ok) {
          showSuccessMessage(t('quickNote.lifelogSaved', undefined, '✅ Lifelog 已保存'));
          await teardownQuickNoteDialog(dialog, true);
        } else {
          alert(t('quickNote.lifelogSaveFailedRetry', undefined, 'Lifelog 保存失败，请重试'));
        }
        return;
      }
      const success = await runQuickNoteSave(
        inputHandle,
        notebookId,
        documentId,
        saveType,
        insertPosition,
        isFromButton,
      );
      if (success) {
        showSuccessMessage(saveType === 'document'
          ? t('quickNote.savedToDocument', undefined, '✅ 内容已追加到文档')
          : t('quickNote.saved', undefined, '✅ 记事已保存'));
        await teardownQuickNoteDialog(dialog, true);
      }
    } catch {
      alert(t('quickNote.noteSaveFailedRetry', undefined, '记事保存失败，请重试'));
    }
  };

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = t('quickNote.cancel', undefined, '取消');
  cancelBtn.dataset.quickNoteAction = 'cancel';
  cancelBtn.style.cssText = `
    font-size: 17px;
    letter-spacing: 0.5px;
    padding: 10px 24px;
    background: ${isDark ? '#333' : (isAppleStyle ? '#E5E5EA' : 'transparent')};
    color: ${isDark ? '#e0e0e0' : (isAppleStyle ? '#000' : '#5f6368')};
    border: ${isDark ? '1px solid #555' : (isAppleStyle ? 'none' : '1px solid #e0e0e0')};
    border-radius: 10px;
    font-weight: 500;
    cursor: pointer;
  `;
  // 防止按钮获取焦点，保持输入法不关闭
  cancelBtn.tabIndex = -1;
  // 阻止 mousedown 导致的焦点转移
  cancelBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  cancelBtn.onclick = async () => {
    // Lifelog 模式从当前 handle 判断
    const hasContent = isLifelogMode
      ? !!(getActiveQuickNoteInput()?.element.querySelector('textarea') as HTMLTextAreaElement)?.value.trim()
      : !!(await inputHandle.getContent())
    // 本地编辑器是空的，但内核里的草稿块已有内容（多半是电脑端编辑了手机端创建的块）：
    // 直接把内容读回弹窗，不关闭、不删除；之后取消/发送仍走原来的逻辑。
    if (!hasContent && inputHandle.hasDraftContent && await inputHandle.hasDraftContent()) {
      await inputHandle.reloadDraft?.()
      return
    }
    if (hasContent) {
      const confirmed = await new Promise<boolean>((resolve) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = `
          position: fixed; inset: 0; z-index: 2147483647;
          display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,0.35);
          backdrop-filter: blur(4px);
          -webkit-backdrop-filter: blur(4px);
          animation: tc-confirm-fade-in 0.15s ease-out;
        `;
        const box = document.createElement('div');
        box.style.cssText = `
          width: min(260px, 80vw);
          background: ${isDark ? '#2c2c2e' : '#ffffff'};
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 8px 40px rgba(0,0,0,0.18);
          animation: tc-confirm-scale-in 0.2s ease-out;
        `;
        const msg = document.createElement('div');
        msg.textContent = t('quickNote.confirmDiscard', undefined, '当前内容尚未保存，确定要取消吗？');
        msg.style.cssText = `
          padding: 20px 16px 18px;
          font-size: 17px;
          text-align: center;
          color: ${isDark ? '#e0e0e0' : '#1c1c1e'};
          line-height: 1.5;
          word-break: break-word;
        `;
        const actions = document.createElement('div');
        actions.style.cssText = `
          border-top: 0.5px solid ${isDark ? '#38383a' : '#c6c6c8'};
          display: flex;
        `;
        const makeAction = (text: string, bold: boolean, isConfirm: boolean) => {
          const btn = document.createElement('button');
          btn.textContent = text;
          btn.style.cssText = `
            flex: 1;
            padding: 11px 0;
            font-size: 17px;
            background: transparent;
            color: ${isConfirm
              ? (isDark ? '#4da3ff' : '#007aff')
              : (isDark ? '#8e8e93' : '#8e8e93')};
            border: none;
            border-right: ${isConfirm ? 'none' : `0.5px solid ${isDark ? '#38383a' : '#c6c6c8'}`};
            font-weight: ${bold ? 600 : 400};
            cursor: pointer;
          `;
          btn.onclick = () => {
            overlay.remove();
            resolve(isConfirm);
          };
          return btn;
        };
        actions.appendChild(makeAction(t('quickNote.confirm', undefined, '确定'), false, true));
        actions.appendChild(makeAction(t('quickNote.cancel', undefined, '取消'), true, false));
        box.appendChild(msg);
        box.appendChild(actions);
        overlay.appendChild(box);
        // 注入动画 keyframes（仅首次）
        if (!document.getElementById('tc-confirm-anim-style')) {
          const style = document.createElement('style');
          style.id = 'tc-confirm-anim-style';
          style.textContent = `
            @keyframes tc-confirm-fade-in { from { opacity:0 } to { opacity:1 } }
            @keyframes tc-confirm-scale-in { from { opacity:0; transform:scale(0.92) } to { opacity:1; transform:scale(1) } }
          `;
          document.head.appendChild(style);
        }
        document.body.appendChild(overlay);
      });
      if (!confirmed) return;
    }
    await teardownQuickNoteDialog(dialog, true);
  };

  buttonContainer.appendChild(cancelBtn);

  // 块格式时：取消与发送之间插入缩进/反缩进图标按钮
  if (inputFormat === 'block') {
    const makeListBtn = (svgHtml: string, title: string, shiftKey: boolean) => {
      const btn = document.createElement('button');
      btn.title = title;
      btn.innerHTML = svgHtml;
      btn.style.cssText = `
        display: flex; align-items: center; justify-content: center;
        width: 32px; height: 32px;
        background: ${isDark ? '#444' : '#f0f0f0'};
        border: 1px solid ${isDark ? '#666' : '#ddd'};
        border-radius: 8px;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
        transition: transform 0.1s, background 0.1s;
      `;
      const svg = btn.querySelector('svg') as SVGSVGElement;
      if (svg) {
        svg.style.cssText = `width:18px;height:18px;fill:none;stroke:${isDark ? '#e0e0e0' : '#333'};stroke-width:2;stroke-linecap:round;stroke-linejoin:round;`;
      }
      btn.tabIndex = -1;
      const pressBg = isDark ? '#555' : '#e0e0e0';
      const normalBg = isDark ? '#444' : '#f0f0f0';
      const press = () => { btn.style.transform = 'scale(0.88)'; btn.style.background = pressBg; };
      const release = () => { btn.style.transform = ''; btn.style.background = normalBg; };
      const doAction = () => {
        const wysiwyg = inputHandle.element.querySelector('.protyle-wysiwyg') as HTMLElement | null;
        if (!wysiwyg) return;
        wysiwyg.focus({ preventScroll: true });
        const ev = new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Tab',
          code: 'Tab',
          keyCode: 9,
          which: 9,
          shiftKey,
          ctrlKey: false,
          altKey: false,
          metaKey: false,
        });
        try {
          Object.defineProperty(ev, 'keyCode', { configurable: true, get: () => 9 });
          Object.defineProperty(ev, 'which', { configurable: true, get: () => 9 });
        } catch { /* ignore */ }
        wysiwyg.dispatchEvent(ev);
      };
      btn.addEventListener('touchstart', (e) => { press(); }, { passive: true });
      btn.addEventListener('touchend', (e) => {
        release();
        e.preventDefault(); // 防止 300ms 延迟，同时阻止后续 mousedown
        doAction();
      });
      btn.addEventListener('touchcancel', () => release());
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); press(); });
      btn.addEventListener('mouseup', (e) => {
        release();
        if (e.button === 0) doAction();
      });
      btn.addEventListener('mouseleave', () => release());
      return btn;
    };

    const outdentSvg = '<svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><polyline points="7 3 4 6 7 9"/><line x1="6" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/></svg>';
    const indentSvg = '<svg viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><polyline points="17 3 20 6 17 9"/><line x1="3" y1="12" x2="18" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/></svg>';
    const outdentBtn = makeListBtn(outdentSvg, t('quickNote.decreaseIndent', undefined, '减少缩进'), true);
    const indentBtn = makeListBtn(indentSvg, t('quickNote.increaseIndent', undefined, '提升层级'), false);
    buttonContainer.appendChild(outdentBtn);
    buttonContainer.appendChild(indentBtn);
    lifelogIndentBtns = [outdentBtn, indentBtn];

    // 键盘弹出时显示，收起时隐藏
    outdentBtn.style.display = 'none';
    indentBtn.style.display = 'none';
    const listBtns = [outdentBtn, indentBtn];
    const vv = window.visualViewport;
    if (vv) {
      const baseHeight = vv.height;
      const onResize = () => {
        if (isLifelogMode) return;
        const open = vv.height < baseHeight - 30;
        const display = open ? '' : 'none';
        listBtns[0].style.display = display;
        listBtns[1].style.display = display;
      };
      vv.addEventListener('resize', onResize);
      dialog.addEventListener('DOMNodeRemoved', () => vv.removeEventListener('resize', onResize));
    }
  }

  buttonContainer.appendChild(saveBtn);

  content.appendChild(title);
  content.appendChild(mainContainer);
  content.appendChild(buttonContainer);
  dialog.appendChild(content);

  document.body.appendChild(dialog);

  // pendingLifelogConfig 已在构建弹窗时直接处理，此处清理并聚焦
  if (pendingLifelogConfig) {
    pendingLifelogConfig = null;
    setTimeout(() => {
      const ta = getActiveQuickNoteInput()?.element.querySelector('textarea') as HTMLTextAreaElement | null;
      ta?.focus();
    }, 50);
  }

  // 延后预打开扩展工具栏（隐藏状态），让弹窗先渲染出来
  setTimeout(() => preOpenHiddenQuickNoteOverflowToolbar('mobile'), 100);

  // 电脑端特有功能：自动聚焦、Enter发送、Esc取消（仅纯文本）
  if (!isMobileDevice() && isFromButton && inputHandle.isPlainTextarea()) {
    const textarea = inputHandle.element.querySelector('textarea') as HTMLTextAreaElement | null;
    if (textarea) {
      if (dialogFocusTimer) {
        clearTimeout(dialogFocusTimer);
      }
      dialogFocusTimer = setTimeout(() => {
        textarea.focus();
        textarea.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            saveBtn.click();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelBtn.click();
          }
        });
        dialogFocusTimer = null;
      }, 100);
    }
  }

  // 记录弹窗打开时间，用于保护期机制
  dialogOpenTime = Date.now();

  // 更新最后显示弹窗时间，用于冷却期判断（按钮触发的除外）
  if (!isFromButton) {
    lastDialogShowTime = Date.now();
  }

  // 移动端：自动聚焦输入框，弹出输入法（根据开关配置）
  if (isMobileDevice()) {
    if (isFromButton) {
      // 按钮触发：检查开关后直接聚焦
      if (pluginInstance?.mobileFeatureConfig?.quickNoteAutoFocusButton !== false) {
        setTimeout(() => {
          inputHandle.focus();
        }, 300);
      }
    } else {
      // 自动触发：检查开关后标记等切回前台时聚焦
      if (pluginInstance?.mobileFeatureConfig?.quickNoteAutoFocusFirstPopup !== false) {
        needsInitialFocus = true;
      }
    }
  }
}

// 清理预打开的隐藏扩展工具栏（手机端 + 电脑端记事弹窗）
function cleanupQuickNoteOverflowToolbarLayers() {
  document.querySelectorAll('.overflow-toolbar-layer, .desktop-overflow-toolbar-layer').forEach(el => el.remove());
  document.querySelectorAll('[data-custom-button="overflow-button-mobile"], [data-custom-button="overflow-button-desktop"]').forEach((btn) => {
    const overflowBtn = btn as HTMLElement;
    overflowBtn.classList.remove('overflow-active');
    overflowBtn.style.backgroundColor = 'transparent';
  });
}

function preOpenHiddenQuickNoteOverflowToolbar(platform: 'mobile' | 'desktop'): void {
  const overflowId = platform === 'desktop' ? 'overflow-button-desktop' : 'overflow-button-mobile';
  const layerSelector = platform === 'desktop' ? '.desktop-overflow-toolbar-layer' : '.overflow-toolbar-layer';
  const overflowBtn = document.querySelector(`[data-custom-button="${overflowId}"]`) as HTMLElement | null;
  if (!overflowBtn || document.querySelectorAll(layerSelector).length > 0) {
    return;
  }
  overflowBtn.click();
  document.querySelectorAll(layerSelector).forEach(el => {
    (el as HTMLElement).style.visibility = 'hidden';
    (el as HTMLElement).style.pointerEvents = 'none';
    (el as HTMLElement).style.animation = 'none';
  });
  overflowBtn.classList.remove('overflow-active');
  overflowBtn.style.backgroundColor = 'transparent';
}

// 关闭记事弹窗的函数（兼容移动端 / 电脑端 id）
async function closeNoteDialog() {
  const noteDialog = getQuickNoteDialogElement();
  if (noteDialog) {
    const timeSinceOpen = Date.now() - dialogOpenTime;
    if (timeSinceOpen < DIALOG_PROTECTION_MS) {
      return;
    }
    const handle = getActiveQuickNoteInput();
    if (handle) {
      const hasContent = await handle.getContent()
      if (hasContent) return
    }
    const isMobileDialog = noteDialog.id === 'quick-note-dialog';
    await teardownQuickNoteDialog(noteDialog, isMobileDialog);
    lastDialogShowTime = Date.now();
  }
}

// 立即关闭记事弹窗的函数（无延迟）
async function closeNoteDialogImmediately() {
  const noteDialog = getQuickNoteDialogElement();
  if (noteDialog) {
    const isMobileDialog = noteDialog.id === 'quick-note-dialog';
    await teardownQuickNoteDialog(noteDialog, isMobileDialog);
    lastDialogShowTime = Date.now();
  }
}
/**
 * 创建按钮元素
 * 根据按钮配置创建克隆按钮
 */
function createClonedButton(buttonConfig: any, originalBtn: HTMLElement | null, isDark: boolean): HTMLElement {
  // 创建按钮副本
  const clonedBtn = document.createElement('button');
  
  // 防止按钮获取焦点，保持输入法不关闭
  clonedBtn.tabIndex = -1;
  // 阻止 mousedown 导致的焦点转移，保持 textarea/contenteditable 选区不丢失
  clonedBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    // 图片按钮：在最早时机预存光标，此时编辑器肯定还没失焦
    if (buttonConfig.type === 'author-tool' && buttonConfig.authorToolSubtype === 'image-upload') {
      try { preSaveBlockCursor() } catch { /* ignore */ }
    }
  });
  // 图片按钮额外防 touchstart（移动端先于 mousedown 触发，防止键盘提前收起导致失焦）
  if (buttonConfig.type === 'author-tool' && buttonConfig.authorToolSubtype === 'image-upload') {
    clonedBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      try { preSaveBlockCursor() } catch { /* ignore */ }
    }, { passive: false });
  }

  // 获取配置的按钮样式
  const useCustomStyle = pluginInstance?.mobileFeatureConfig?.useCustomButtonStyle || false;
  const buttonHeight = useCustomStyle
    ? (pluginInstance?.mobileFeatureConfig?.quickNoteButtonHeight || 50)
    : 50;  // 默认配置
  const buttonMinWidth = useCustomStyle
    ? (pluginInstance?.mobileFeatureConfig?.quickNoteButtonMinWidth || 36)
    : 36;  // 默认配置
  const buttonMargin = useCustomStyle
    ? (pluginInstance?.mobileFeatureConfig?.quickNoteButtonMargin || 2)
    : 2;   // 默认配置
  const buttonPadding = useCustomStyle
    ? (pluginInstance?.mobileFeatureConfig?.quickNoteButtonPadding || 8)
    : 8;   // 默认配置

  // 设置按钮基本样式
  clonedBtn.style.cssText = `
    min-width: ${buttonMinWidth}px;
    height: ${buttonHeight}px;
    padding: 4px ${buttonPadding}px;
    margin: ${buttonMargin}px;
    border: 1px solid ${isDark ? '#404040' : '#e0e0e0'};
    border-radius: 6px;
    background: ${isDark ? '#2a2a2a' : 'white'};
    color: ${isDark ? '#e0e0e0' : '#333'};
    font-size: 14px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s ease;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1);
  `;
  
  const buttonDisplayName = getButtonDisplayName(buttonConfig);
  clonedBtn.title = buttonDisplayName;
  clonedBtn.dataset.buttonId = buttonConfig.id;
  
  // 设置按钮内容（图标）
  if (buttonConfig.icon) {
    if (buttonConfig.icon.startsWith('icon')) {
      // 思源内置图标
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', `${buttonConfig.iconSize || 16}`);
      svg.setAttribute('height', `${buttonConfig.iconSize || 16}`);
      svg.style.cssText = 'flex-shrink: 0; display: block;';
      svg.style.fill = 'currentColor';

      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', `#${buttonConfig.icon}`);
      svg.appendChild(use);
      
      clonedBtn.appendChild(svg);
    } else if (buttonConfig.icon.startsWith('lucide:')) {
      const iconName = buttonConfig.icon.substring(7);
      const svgString = lucideToSvg(iconName, buttonConfig.iconSize || 16);
      if (svgString) {
        clonedBtn.innerHTML = svgString;
        const svg = clonedBtn.querySelector('svg');
        if (svg) svg.style.cssText = 'flex-shrink:0;display:block';
      } else {
        clonedBtn.textContent = iconName;
        clonedBtn.style.fontSize = `${buttonConfig.iconSize || 16}px`;
      }
    } else if (/\.(png|jpg|jpeg|gif|svg)$/i.test(buttonConfig.icon)) {
      // 图片路径（自定义图标）
      const pluginName = 'siyuan-toolbar-customizer';
      const imagePath = buttonConfig.icon.startsWith('/plugins/') ? buttonConfig.icon : `/plugins/${pluginName}/${buttonConfig.icon}`;
      const img = document.createElement('img');
      img.src = imagePath;
      img.style.cssText = `
        width: ${buttonConfig.iconSize || 20}px;
        height: ${buttonConfig.iconSize || 20}px;
        object-fit: contain;
        flex-shrink: 0;
        display: block;
      `;
      clonedBtn.appendChild(img);
    } else {
      // Emoji 或其他文本图标
      clonedBtn.textContent = buttonConfig.icon;
      clonedBtn.style.fontSize = `${buttonConfig.iconSize || 16}px`;
    }
  } else {
    clonedBtn.textContent = buttonDisplayName || t('quickNote.buttonFallback', undefined, '按钮');
  }

  // 如果开启显示名称，显示文字代替图标
  if (buttonConfig.showName && buttonDisplayName) {
    const nameLength = buttonDisplayName.length;
    // 最多显示4个字，超过则截取前4个字
    const displayName = nameLength > 4 ? buttonDisplayName.slice(0, 4) : buttonDisplayName;
    clonedBtn.innerHTML = '';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = displayName;
    // 动态计算字体大小：字数越少字体越大，字数越多字体越小
    const displayLength = displayName?.length || 0;
    let fontSize = 18; // 默认字体大小
    if (displayLength === 1) fontSize = 22;
    else if (displayLength === 2) fontSize = 20;
    else if (displayLength === 3) fontSize = 18;
    else if (displayLength >= 4) fontSize = 16;
    nameSpan.style.cssText = `
      font-size: ${fontSize}px;
      width: 100%;
      text-align: center;
    `;
    clonedBtn.appendChild(nameSpan);
  }
  
  // 添加hover效果
  clonedBtn.addEventListener('mouseenter', () => {
    clonedBtn.style.backgroundColor = isDark ? 'rgba(255, 255, 255, 0.08)' : '#f5f5f5';
    clonedBtn.style.transform = 'translateY(-1px)';
    clonedBtn.style.boxShadow = '0 2px 6px rgba(0,0,0,0.15)';
  });

  clonedBtn.addEventListener('mouseleave', () => {
    clonedBtn.style.backgroundColor = isDark ? '#2a2a2a' : 'white';
    clonedBtn.style.transform = 'translateY(0)';
    clonedBtn.style.boxShadow = '0 1px 3px rgba(0,0,0,0.1)';
  });
  
  // 阻止 mousedown 导致的焦点转移（保持输入法状态）
  clonedBtn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  
  // 移动端：不能对 touchstart 调用 preventDefault（会阻止 click）
  // 改用 touchend 作为备用触发方式
  let touchHandled = false;
  clonedBtn.addEventListener('touchend', (e) => {
    e.preventDefault();
    if (touchHandled) return;
    touchHandled = true;
    setTimeout(() => { touchHandled = false; }, 100);
    clonedBtn.click(); // 触发 click 事件
  });
  
  return clonedBtn;
}

/**
 * 渲染按钮列表
 * @param overflowMode all=弹窗内平铺全部按钮；split=主栏+⋯扩展层
 */
function renderButtons(
  container: HTMLElement,
  buttonConfigs: any[],
  sortMethod: string,
  isDark: boolean,
  overflowButtonId = 'overflow-button-mobile',
  overflowMode: 'all' | 'split' = 'all',
): void {
  const enabledConfigs = buttonConfigs.filter(btn => btn.enabled !== false)

  let configsToRender: any[]
  let overflowConfigs: any[] = []
  let overflowBtnConfig: any | null = null

  if (overflowMode === 'split') {
    overflowBtnConfig = enabledConfigs.find(btn => btn.id === overflowButtonId) ?? null
    configsToRender = enabledConfigs.filter(
      btn => btn.id !== overflowButtonId && (btn.overflowLevel ?? 0) === 0,
    )
    overflowConfigs = enabledConfigs.filter(
      btn => btn.id !== overflowButtonId && (btn.overflowLevel ?? 0) > 0,
    )
    if (overflowBtnConfig && overflowConfigs.length > 0) {
      configsToRender = [...configsToRender, overflowBtnConfig]
    } else if (overflowConfigs.length > 0) {
      // 无 ⋯ 按钮时，扩展层按钮仍平铺显示
      configsToRender = [...configsToRender, ...overflowConfigs]
      overflowConfigs = []
      overflowBtnConfig = null
    } else {
      overflowBtnConfig = null
    }
  } else {
    configsToRender = enabledConfigs.filter(btn => btn.id !== overflowButtonId)
  }

  const wrapper = document.createElement('div')
  wrapper.className = 'quick-note-toolbar-wrapper'
  wrapper.style.cssText = 'width: 100%;'

  const buttonsContainer = document.createElement('div')
  buttonsContainer.className = 'buttons-container'

  const useCustomStyle = pluginInstance?.mobileFeatureConfig?.useCustomButtonStyle || false
  const buttonGap = useCustomStyle
    ? (pluginInstance?.mobileFeatureConfig?.quickNoteButtonGap || 6)
    : 6

  let sortedConfigs: any[]
  const flexBase = `
      display: flex;
      flex-wrap: wrap;
      gap: ${buttonGap}px;
      align-content: flex-start;
      padding: 6px 0;
      width: 100%;
    `

  if (sortMethod === 'topToolbar') {
    buttonsContainer.style.cssText = `${flexBase} flex-direction: row-reverse; justify-content: center;`
    sortedConfigs = [...configsToRender].sort((a, b) => a.sort - b.sort)
  } else {
    buttonsContainer.style.cssText = `${flexBase} flex-direction: row; justify-content: center;`
    sortedConfigs = [...configsToRender].sort((a, b) => b.sort - a.sort)
  }

  const overflowPanel = document.createElement('div')
  overflowPanel.className = 'quick-note-overflow-panel buttons-container'
  overflowPanel.style.cssText = `
    display: none;
    flex-wrap: wrap;
    gap: ${buttonGap}px;
    justify-content: center;
    padding: 4px 0 2px;
    width: 100%;
    border-top: 1px dashed ${isDark ? '#404040' : '#e0e0e0'};
    margin-top: 4px;
  `

  const mountButton = (target: HTMLElement, buttonConfig: any, isOverflowToggle = false) => {
    const originalBtn = document.querySelector(`[data-custom-button="${buttonConfig.id}"]`) as HTMLElement
    const clonedBtn = createClonedButton(buttonConfig, originalBtn, isDark)

    if (isOverflowToggle) {
      clonedBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const opening = overflowPanel.style.display === 'none'
        overflowPanel.style.display = opening ? 'flex' : 'none'
        clonedBtn.classList.toggle('overflow-active', opening)
        clonedBtn.style.backgroundColor = opening
          ? 'color-mix(in srgb, var(--b3-theme-on-surface) 10%, transparent)'
          : (isDark ? '#2a2a2a' : 'white')
      })
    } else {
      clonedBtn.addEventListener('click', async (e) => {
        e.preventDefault()
        e.stopPropagation()
        await handleButtonClick(buttonConfig, originalBtn)
      })
    }

    target.appendChild(clonedBtn)
  }

  sortedConfigs.forEach((buttonConfig) => {
    const isOverflowToggle = overflowMode === 'split'
      && overflowBtnConfig != null
      && buttonConfig.id === overflowButtonId
    mountButton(buttonsContainer, buttonConfig, isOverflowToggle)
  })

  if (overflowMode === 'split' && overflowConfigs.length > 0) {
    const sortedOverflow = sortMethod === 'topToolbar'
      ? [...overflowConfigs].sort((a, b) => a.sort - b.sort)
      : [...overflowConfigs].sort((a, b) => b.sort - a.sort)
    sortedOverflow.forEach((buttonConfig) => mountButton(overflowPanel, buttonConfig))
  }

  if (buttonsContainer.children.length === 0 && overflowPanel.children.length === 0) {
    const noButtonsMsg = document.createElement('div')
    noButtonsMsg.textContent = t('quickNote.noAvailableButtons', undefined, '暂无可用按钮')
    noButtonsMsg.style.cssText = `
      font-size: 12px;
      color: #999;
      text-align: center;
      padding: 20px;
    `
    container.appendChild(noButtonsMsg)
    return
  }

  wrapper.appendChild(buttonsContainer)
  if (overflowMode === 'split' && overflowConfigs.length > 0) {
    wrapper.appendChild(overflowPanel)
  }
  container.appendChild(wrapper)
}

/**
 * 切换到 Lifelog 模式：工具栏变为分类按钮 + 输入框切换为纯文本
 */
async function switchToLifelogMode(buttonConfig: any): Promise<void> {
  const notebookId = buttonConfig.lifeLogNotebookId;
  if (!notebookId) {
    Notify.showErrorCommandCannotExecute(t('quickNote.configureNotebook', undefined, '请先配置笔记本ID'));
    return;
  }
  if (!lifelogToolbarContainer) return;

  const categories = buttonConfig.lifeLogCategories || ['学习', '工作', '生活'];
  lifelogNotebookId = notebookId;
  lifelogCategories = categories;
  lifelogSelectedCategory = categories[0];
  isLifelogMode = true;

  // 隐藏缩进按钮
  lifelogIndentBtns.forEach((b) => { b.style.display = 'none'; });

  // 检查是否有已有内容，有则提示确认
  const oldHandle = getActiveQuickNoteInput();
  let existingText = '';
  if (oldHandle) {
    const ta = oldHandle.element.querySelector('textarea') as HTMLTextAreaElement | null;
    if (ta) {
      existingText = ta.value.trim();
    } else {
      const wysiwyg = oldHandle.element.querySelector('.protyle-wysiwyg') as HTMLElement | null;
      if (wysiwyg) existingText = (wysiwyg.textContent || '').replace(/\u200b/g, '').trim();
    }
  }
  if (existingText) {
    const confirmed = await new Promise<boolean>((resolve) => {
      const overlay = document.createElement('div');
      overlay.style.cssText = `
        position: fixed; inset: 0; z-index: 2147483647;
        display: flex; align-items: center; justify-content: center;
        background: rgba(0,0,0,0.35);
        backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
        animation: tc-confirm-fade-in 0.15s ease-out;
      `;
      const box = document.createElement('div');
      box.style.cssText = `
        width: min(260px, 80vw); background: ${isSiyuanDarkMode() ? '#2c2c2e' : '#fff'};
        border-radius: 14px; overflow: hidden;
        box-shadow: 0 8px 40px rgba(0,0,0,0.18);
        animation: tc-confirm-scale-in 0.2s ease-out;
      `;
      const msg = document.createElement('div');
      msg.textContent = t('quickNote.confirmSwitchToLifelog', undefined, '当前内容尚未保存，切换到 LifeLog 将清空，确定吗？');
      msg.style.cssText = `padding: 20px 16px 18px; font-size: 17px; text-align: center; color: ${isSiyuanDarkMode() ? '#e0e0e0' : '#1c1c1e'}; line-height: 1.5;`;
      const actions = document.createElement('div');
      actions.style.cssText = `border-top: 0.5px solid ${isSiyuanDarkMode() ? '#38383a' : '#c6c6c8'}; display: flex;`;
      const mkBtn = (text: string, isConfirm: boolean) => {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.style.cssText = `flex:1; padding:11px 0; font-size:17px; background:transparent; color:${isSiyuanDarkMode() ? '#4da3ff' : '#007aff'}; border:none; border-right:0.5px solid ${isSiyuanDarkMode() ? '#38383a' : '#c6c6c8'}; cursor:pointer;`;
        btn.onclick = () => { overlay.remove(); resolve(isConfirm); };
        return btn;
      };
      actions.appendChild(mkBtn(t('quickNote.confirm', undefined, '确定'), true));
      actions.appendChild(mkBtn(t('quickNote.cancel', undefined, '取消'), false));
      box.appendChild(msg); box.appendChild(actions);
      overlay.appendChild(box);
      if (!document.getElementById('tc-confirm-anim-style')) {
        const style = document.createElement('style'); style.id = 'tc-confirm-anim-style';
        style.textContent = `@keyframes tc-confirm-fade-in { from { opacity:0 } to { opacity:1 } } @keyframes tc-confirm-scale-in { from { opacity:0; transform:scale(0.92) } to { opacity:1; transform:scale(1) } }`;
        document.head.appendChild(style);
      }
      document.body.appendChild(overlay);
    });
    if (!confirmed) return;
  }

  isLifelogMode = true;

  // 标题改为 Lifelog
  if (lifelogDialogTitle) lifelogDialogTitle.textContent = '📒 LifeLog';

  // 销毁当前 inputHandle，创建纯文本 inputHandle（如果已是纯文本则跳过，避免输入法闪烁）
  if (oldHandle) {
    if (oldHandle.isPlainTextarea()) {
      // 已经是纯文本，清空内容即可，不销毁重建
      const ta = oldHandle.element.querySelector('textarea') as HTMLTextAreaElement | null;
      if (ta) ta.value = '';
    } else {
      // 块格式：销毁旧 Protyle，创建纯文本输入区
      const noteSection = oldHandle.element.parentElement;
      if (oldHandle.cancelDraft) {
        try { await oldHandle.cancelDraft(); } catch { /* ignore */ }
      }
      oldHandle.destroy();
      const isDark = isSiyuanDarkMode();
      const fontSize = getQuickNoteFontSize(true);
      const newHandle = await createQuickNoteInputArea({
        format: 'plain', isMobile: true, isDark, fontSize, placeholder: t('quickNote.placeholder.content', undefined, '请输入内容...'),
      });
      setActiveQuickNoteInput(newHandle);
      noteSection?.appendChild(newHandle.element);
      setTimeout(() => (newHandle.element.querySelector('textarea') as HTMLTextAreaElement)?.focus(), 50);
    }
  }

  // 工具栏变为分类按钮
  const isDark = isSiyuanDarkMode();
  const container = lifelogToolbarContainer;
  container.innerHTML = '';
  container.style.cssText = `
    display: flex; flex-wrap: wrap; gap: 8px;
    justify-content: center; align-items: center;
    padding: 4px 0;
  `;

  // 分类按钮
  const normalBg = isDark ? '#333' : '#f2f2f7';
  const normalColor = isDark ? '#e0e0e0' : '#333';
  const activeBg = isDark ? '#4da3ff' : '#007aff';
  const catFontSize = buttonConfig.lifeLogCatFontSize ?? 14;
  const catPadding = buttonConfig.lifeLogCatPadding ?? 8;
  categories.forEach((cat) => {
    const btn = document.createElement('button');
    btn.textContent = cat;
    const isActive = cat === lifelogSelectedCategory;
    btn.style.cssText = `
      font-size: ${catFontSize}px; padding: ${catPadding}px ${catPadding * 2}px;
      background: ${isActive ? activeBg : normalBg};
      color: ${isActive ? 'white' : normalColor};
      border: none; border-radius: 16px;
      cursor: pointer;
      transition: background 0.15s, color 0.15s;
    `;
    btn.tabIndex = -1;
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('touchstart', (e) => e.preventDefault(), { passive: true });
    btn.onclick = () => {
      lifelogSelectedCategory = cat;
      container.querySelectorAll('.tc-lifelog-cat').forEach((b) => {
        const el = b as HTMLElement;
        el.style.background = normalBg;
        el.style.color = normalColor;
      });
      btn.style.background = activeBg;
      btn.style.color = 'white';
    };
    btn.classList.add('tc-lifelog-cat');
    container.appendChild(btn);
  });
}

/**
 * Lifelog 内容写入每日笔记（3层降级）
 */
async function saveLifelogContent(notebookId: string, content: string): Promise<boolean> {
  try {
    // 优先：appendDailyNoteBlock
    const r = await fetchSyncPost('/api/block/appendDailyNoteBlock', {
      data: content,
      dataType: 'markdown',
      notebook: notebookId,
    });
    if (r.code === 0) return true;
  } catch { /* fallthrough */ }

  try {
    // 降级1：getDailyNote + appendBlock
    const daily = await fetchSyncPost('/api/filetree/getDailyNote', { notebook: notebookId });
    if (daily.code === 0 && daily.data?.box) {
      const r = await fetchSyncPost('/api/block/appendBlock', {
        dataType: 'markdown',
        data: content,
        parentID: daily.data.id,
      });
      if (r.code === 0) return true;
    }
    // 降级2：createDailyNote + appendBlock
    const today = new Date();
    const title = `${today.getFullYear()}年${String(today.getMonth() + 1).padStart(2, '0')}月${String(today.getDate()).padStart(2, '0')}日`;
    const created = await fetchSyncPost('/api/filetree/createDailyNote', { notebook: notebookId, title });
    if (created.code === 0 && created.data) {
      const r = await fetchSyncPost('/api/block/appendBlock', {
        dataType: 'markdown',
        data: content,
        parentID: created.data,
      });
      if (r.code === 0) return true;
    }
  } catch { /* all failed */ }
  return false;
}

/**
 * 同步判断一键记事弹窗输入区是否有内容（不 await，避免移动端丢失点击手势）
 */
function quickNoteInputHasContent(input: QuickNoteInputHandle | null): boolean {
  if (!input) return false
  if (input.isPlainTextarea()) {
    const ta = input.element.querySelector('textarea') as HTMLTextAreaElement | null
    return !!(ta?.value || '').trim()
  }
  const wysiwyg = input.element.querySelector('.protyle-wysiwyg')
  if (!wysiwyg) return false
  const text = (wysiwyg.textContent || '').replace(/\u200b/g, '').trim()
  return !!text || !!wysiwyg.querySelector('img, [data-type="img"]')
}

function ensureImagePromptModeStyle(): void {
  if (document.getElementById('tc-image-prompt-mode-style')) return
  const style = document.createElement('style')
  style.id = 'tc-image-prompt-mode-style'
  style.textContent = `
    .tc-image-prompt-dimmed {
      opacity: 0.35 !important;
      filter: grayscale(0.6) !important;
      pointer-events: none !important;
      cursor: not-allowed !important;
    }
    .tc-image-prompt-active {
      border-color: var(--b3-theme-primary, #3b82f6) !important;
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--b3-theme-primary, #3b82f6) 35%, transparent) !important;
      background-color: color-mix(in srgb, var(--b3-theme-primary, #3b82f6) 18%, transparent) !important;
      color: var(--b3-theme-primary, #3b82f6) !important;
      opacity: 1 !important;
      filter: none !important;
      pointer-events: none !important;
    }
  `
  document.head.appendChild(style)
}

/** 进入图片记事模式：⑧ 高亮生效，其他按钮/工具禁用，仅保留输入、取消、发送 */
function enterImagePromptMode(dialog: HTMLElement, buttonConfig: any, activeButton: HTMLElement | null): void {
  exitImagePromptMode()
  ensureImagePromptModeStyle()
  const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button'))
  for (const btn of buttons) {
    const action = btn.dataset.quickNoteAction
    if (action === 'send' || action === 'cancel') {
      btn.classList.remove('tc-image-prompt-dimmed', 'tc-image-prompt-active')
      continue
    }
    if (activeButton && btn === activeButton) {
      btn.classList.remove('tc-image-prompt-dimmed')
      btn.classList.add('tc-image-prompt-active')
    } else {
      btn.classList.remove('tc-image-prompt-active')
      btn.classList.add('tc-image-prompt-dimmed')
    }
  }
  imagePromptMode = {
    dialog,
    buttonConfig,
    activeButton,
    busy: false,
  }
  try { getActiveQuickNoteInput()?.focus() } catch { /* ignore */ }
}

function exitImagePromptMode(): void {
  const mode = imagePromptMode
  if (mode) {
    for (const btn of Array.from(mode.dialog.querySelectorAll<HTMLElement>('button'))) {
      btn.classList.remove('tc-image-prompt-dimmed', 'tc-image-prompt-active')
    }
  }
  imagePromptMode = null
}

/**
 * 图片记事模式下点击「发送」：
 * 校验内容 → 打开系统选图器（单选）→ 读取弹窗内容并立即关闭弹窗 → 后台上传、按模板写入日记底部。
 * 注意：必须在用户点击手势内同步调用 pickSingleImageFile()，不能先 await。
 */
async function handleImagePromptSend(): Promise<void> {
  const mode = imagePromptMode
  if (!mode || mode.busy) return
  const dialog = mode.dialog
  const buttonConfig = mode.buttonConfig
  const activeInput = getActiveQuickNoteInput()
  if (!quickNoteInputHasContent(activeInput)) {
    showMessage(t('imagePrompt.emptyContent', undefined, '请输入内容'), 2000, 'error')
    activeInput?.focus()
    return
  }
  mode.busy = true
  // 在打开选图器之前先启动内容提取（不 await，避免丢失用户手势），
  // 用户选图期间内容已经读完，选完图后可以立即关闭弹窗，不再等待异步读取。
  const contentPromise: Promise<string> = (() => {
    try {
      if (activeInput?.getEditableContent) return activeInput.getEditableContent()
      if (activeInput?.isPlainTextarea()) {
        const ta = activeInput.element.querySelector('textarea') as HTMLTextAreaElement | null
        return Promise.resolve((ta?.value || '').trim())
      }
    } catch { /* ignore */ }
    return Promise.resolve('')
  })().catch(() => '')
  // 打开选图器前先让输入区失焦：选图器返回时 WebView 不会把焦点还给输入框，
  // 避免输入法先收起、再短暂弹出、最后随弹窗关闭又收起的闪烁。
  try {
    const active = document.activeElement as HTMLElement | null
    if (active && typeof active.blur === 'function') active.blur()
  } catch { /* ignore */ }
  const file = await pickSingleImageFile()
  if (!imagePromptMode || imagePromptMode.dialog !== dialog) return
  if (!file) {
    mode.busy = false
    activeInput?.focus()
    return
  }
  const content = (await contentPromise).trim()
  if (!content) {
    mode.busy = false
    showMessage(t('imagePrompt.emptyContent', undefined, '请输入内容'), 2000, 'error')
    activeInput?.focus()
    return
  }
  const notebookId = (
    buttonConfig.imageUploadNotebookId
    || activeInPageDialogTarget?.notebookId
    || pluginInstance?.mobileFeatureConfig?.quickNoteNotebookId
    || ''
  ).trim()
  // 选中图片后同步失焦并移除弹窗（立即关闭，不等草稿清理），上传/合成/写入放到后台继续
  closeQuickNoteDialogForImagePrompt(dialog, activeInput)
  const result = await runImagePromptImportWithFile({
    imageUploadNotebookId: notebookId,
    imageUploadTemplate: buttonConfig.imageUploadTemplate,
    showNotification: buttonConfig.showNotification,
  }, content, file)
  if (result.status === 'saved') {
    if (buttonConfig.showNotification !== false) {
      Notify.showSuccess(t('imagePrompt.saved', undefined, '已写入日记'))
    }
    return
  }
  if (result.status === 'error') {
    showMessage(result.message || t('imagePrompt.importFailed', undefined, '图片导入失败'), 3000, 'error')
  }
}

/**
 * 处理按钮点击事件
 * 统一处理各种类型按钮的点击逻辑
 */
async function handleButtonClick(
  buttonConfig: any,
  originalBtn: HTMLElement | null
): Promise<void> {
  try {
    // 扩展工具栏按钮在预打开的隐藏层中，直接搜索即可
    if (!originalBtn) {
      originalBtn = document.querySelector(`[data-custom-button="${buttonConfig.id}"]`) as HTMLElement;
    }
    // 特殊处理：template类型按钮的行为
    if (buttonConfig.type === 'template') {
      const noteDialog = document.getElementById('quick-note-dialog') || document.getElementById('quick-note-dialog-desktop');
      if (noteDialog && buttonConfig.template) {
        // 统一走 processTemplateVariables：与主编辑器/右键菜单/popup-select 同一套变量实现，
        // 支持 {{timestamp}}/{{newline}}，且日期时间用本地时区
        // （原先内联 toISOString 是 UTC，中国时区凌晨 0-8 点 {{date}} 会差一天）
        const templateContent = processTemplateVariables(buttonConfig.template);
        insertTextIntoQuickNoteDialog(templateContent);
        Notify.showInfoTemplateInserted(buttonConfig.showNotification !== false);
      }
      return;
    }
    
    // 特殊处理：author-tool + popup-select 类型按钮
    if (buttonConfig.type === 'author-tool' && buttonConfig.authorToolSubtype === 'popup-select') {
      const templates = buttonConfig.popupSelectTemplates || [];
      if (templates.length === 0) {
        return;
      }
      
      const selectedTemplate = await showPopupSelectDialog(templates);
      
      if (selectedTemplate) {
        const processedContent = processTemplateVariables(selectedTemplate.content);
        insertTextIntoQuickNoteDialog(processedContent);
      }
      
      // 不关闭弹窗，直接返回
      return;
    }

    // 叶归Lifelog适配：切换弹窗为Lifelog模式
    if (buttonConfig.type === 'author-tool' && buttonConfig.authorToolSubtype === 'life-log') {
      const noteDialog = getQuickNoteDialogElement();
      if (noteDialog) {
        switchToLifelogMode(buttonConfig);
      } else {
        pendingLifelogConfig = buttonConfig;
        const nbId = buttonConfig.lifeLogNotebookId || pluginInstance?.mobileFeatureConfig?.quickNoteNotebookId || '';
        void showNoteInputDialogMobile(nbId);
      }
      return;
    }

    // 图片快捷导入
    if (buttonConfig.type === 'author-tool' && buttonConfig.authorToolSubtype === 'image-upload') {
      try {
        const noteDialog = getQuickNoteDialogElement();
        if (noteDialog) {
          const activeInput = getActiveQuickNoteInput();
          const isBlockMode = !!(activeInput && !activeInput.isPlainTextarea());

          // 场景1：选中弹窗的思源块 / 光标在块内 → 始终插入弹窗光标处（旧行为，与开关无关）
          if (isBlockMode && hasQuickNoteBlockCursor()) {
            await pickAndInsertImages();
            return;
          }

          // 场景2：没选中思源块 + 开关打开 → 图片记事模式
          // 点击⑧不立刻选图：⑧高亮生效，其他按钮禁用，只允许输入/取消/发送；
          // 点击「发送」时再单选图片、立即关闭弹窗，后台按模板写入日记底部（见 handleImagePromptSend）
          if (buttonConfig.imageUploadPromptEnabled) {
            const activeButton = Array.from(noteDialog.querySelectorAll<HTMLElement>('[data-button-id]'))
              .find(el => el.dataset.buttonId === buttonConfig.id) ?? null;
            enterImagePromptMode(noteDialog, buttonConfig, activeButton);
            return;
          }

          // 场景3：没选中思源块 + 开关关闭 → 旧行为
          // 块模式：插入弹窗编辑器（无光标时按旧逻辑落到块开头）；纯文本模式：回退原按钮（追加日记底部）
          if (isBlockMode) {
            await pickAndInsertImages();
          } else {
            if (originalBtn) {
              originalBtn.dispatchEvent(new MouseEvent('click', { bubbles: false, cancelable: true, view: window }));
            }
            void closeNoteDialogImmediately();
          }
        } else {
          // 弹窗未打开：回退到原始工具栏按钮行为
          if (originalBtn) {
            originalBtn.dispatchEvent(new MouseEvent('click', { bubbles: false, cancelable: true, view: window }));
          }
        }
      } catch (e) {
        logger.warn('[QuickNote] 图片插入失败:', e)
      }
      return;
    }

    // 其他类型按钮：通过原始按钮触发
    if (originalBtn) {
      // 标记弹窗场景：主按钮处理器执行完的"恢复焦点"逻辑（toolbarManager）会把焦点还给
      // mousedown 时保存的 lastActiveElement（即弹窗编辑器），导致输入法弹出；
      // 处理器读到标记即跳过并清除（这里再兜底延迟清除，防异常路径残留）
      originalBtn.dataset.qnotePopupTrigger = 'true'
      try {
        originalBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      } finally {
        setTimeout(() => { delete originalBtn.dataset.qnotePopupTrigger }, 2000);
      }
      if (buttonConfig.type === 'builtin') {
        if (dialogBuiltinCloseTimer) clearTimeout(dialogBuiltinCloseTimer);
        dialogBuiltinCloseTimer = setTimeout(() => { void closeNoteDialog(); dialogBuiltinCloseTimer = null; }, 100);
      } else {
        void closeNoteDialogImmediately();
      }
    }
    
  } catch (error) {
    alert(t('quickNote.buttonExecutionFailedRetry', undefined, '按钮执行失败，请重试'));
  }
}

/**
 * 主函数：获取并复制底部工具栏按钮
 * 根据配置选择不同的排序方法
 */
function copyBottomToolbarButtons(container: HTMLElement) {
  try {
    let buttonConfigs = (window as any).__mobileButtonConfigs || [];

    // 按配置过滤弹窗按钮（空或undefined则显示全部）
    const quickNoteButtonIds = pluginInstance?.mobileFeatureConfig?.quickNoteButtonIds;
    if (quickNoteButtonIds && quickNoteButtonIds.length > 0) {
      buttonConfigs = buttonConfigs.filter((btn: any) => quickNoteButtonIds.includes(btn.id));
    }

    if (buttonConfigs.length === 0) {
      // 如果没有按钮配置，显示提示信息
      const noButtonsMsg = document.createElement('div');
      noButtonsMsg.textContent = t('quickNote.noButtonConfig', undefined, '暂无按钮配置');
      noButtonsMsg.style.cssText = `
        font-size: 12px;
        color: #999;
        text-align: center;
        padding: 20px;
      `;
      container.appendChild(noButtonsMsg);
      return;
    }

    // 获取排序方法配置（使用从 toolbarManager 导入的 pluginInstance）
    const sortMethod = pluginInstance?.mobileFeatureConfig?.quickNoteSortMethod || 'bottomToolbar';

    // 检测暗黑模式
    const isDark = isSiyuanDarkMode();

    // 为滚动条添加样式（避免重复注入）
    const styleId = 'quick-note-buttons-scrollbar-style';
    if (!document.getElementById(styleId)) {
      const scrollbarStyle = document.createElement('style');
      scrollbarStyle.id = styleId;
      scrollbarStyle.textContent = `
        #quick-note-dialog .buttons-container::-webkit-scrollbar,
        #quick-note-dialog-desktop .buttons-container::-webkit-scrollbar {
          width: 6px;
        }
        #quick-note-dialog .buttons-container::-webkit-scrollbar-track,
        #quick-note-dialog-desktop .buttons-container::-webkit-scrollbar-track {
          background: ${isDark ? '#2a2a2a' : '#f1f1f1'};
          border-radius: 3px;
        }
        #quick-note-dialog .buttons-container::-webkit-scrollbar-thumb,
        #quick-note-dialog-desktop .buttons-container::-webkit-scrollbar-thumb {
          background: ${isDark ? '#555' : '#888'};
          border-radius: 3px;
        }
        #quick-note-dialog .buttons-container::-webkit-scrollbar-thumb:hover,
        #quick-note-dialog-desktop .buttons-container::-webkit-scrollbar-thumb:hover {
          background: ${isDark ? '#777' : '#555'};
        }
      `;
      document.head.appendChild(scrollbarStyle);
    }

    // 根据排序方法调用渲染函数
    renderButtons(container, buttonConfigs, sortMethod, isDark, 'overflow-button-mobile');

  } catch (error) {
    const errorMsg = document.createElement('div');
    errorMsg.textContent = t('quickNote.buttonLoadFailed', undefined, '按钮加载失败');
    errorMsg.style.cssText = `
      font-size: 12px;
      color: #ff6b6b;
      text-align: center;
      padding: 20px;
    `;
    container.appendChild(errorMsg);
  }
}

function copyDesktopQuickNoteToolbarButtons(container: HTMLElement, useOverflowSplit = false) {
  try {
    const buttonConfigs = pluginInstance?.desktopButtonConfigs || [];
    if (buttonConfigs.length === 0) {
      const noButtonsMsg = document.createElement('div');
      noButtonsMsg.textContent = t('quickNote.noDesktopButtonConfig', undefined, '暂无电脑端按钮配置');
      noButtonsMsg.style.cssText = 'font-size: 12px; color: #999; text-align: center; padding: 12px;';
      container.appendChild(noButtonsMsg);
      return;
    }

    const sortMethod = pluginInstance?.mobileFeatureConfig?.quickNoteSortMethod || 'bottomToolbar';
    const isDark = isSiyuanDarkMode();
    renderButtons(
      container,
      buttonConfigs,
      sortMethod,
      isDark,
      'overflow-button-desktop',
      useOverflowSplit ? 'split' : 'all',
    );
  } catch {
    const errorMsg = document.createElement('div');
    errorMsg.textContent = t('quickNote.buttonLoadFailed', undefined, '按钮加载失败');
    errorMsg.style.cssText = 'font-size: 12px; color: #ff6b6b; text-align: center; padding: 12px;';
    container.appendChild(errorMsg);
  }
}

function showSuccessMessage(message: string) {
  const isDark = isSiyuanDarkMode();
  const msg = document.createElement('div');
  msg.textContent = message;
  msg.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    background: ${isDark ? '#4a9eff' : '#4CAF50'};
    color: white;
    padding: 12px 20px;
    border-radius: 6px;
    z-index: 2147483647;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  `;
  
  document.body.appendChild(msg);
  
  setTimeout(() => {
    msg.remove();
  }, 3000);
}

/**
 * 检查一键记事弹窗是否有内容
 * @returns {boolean} 如果有内容返回true，否则返回false
 */
function hasNoteDialogContent(): boolean {
  const noteDialog = document.getElementById('quick-note-dialog') || document.getElementById('quick-note-dialog-desktop');
  if (!noteDialog) {
    return false;
  }

  const handle = getActiveQuickNoteInput();
  if (handle) {
    if (handle.isPlainTextarea()) {
      const textarea = handle.element.querySelector('textarea') as HTMLTextAreaElement | null;
      return !!(textarea?.value.trim());
    }
    const editEl = noteDialog.querySelector('.toolbar-customizer-qnote-protyle [contenteditable="true"]') as HTMLElement | null;
    return !!(editEl?.textContent?.replace(/\u200b/g, '').trim());
  }

  const textarea = noteDialog.querySelector('textarea') as HTMLTextAreaElement | null;
  return !!(textarea?.value.trim());
}

/**
 * 检查小窗模式并决定是否触发弹窗
 * 延迟检测函数，供延迟调用使用
 */
/**
 * ②只在小窗模式：处理小窗模式下的弹窗逻辑
 * 只有当前为小窗模式时才弹窗
 */
function handleSmallWindowOnlyMode() {
  const isSmallWindow = checkIsSmallWindowMode();
  if (!isSmallWindow) {
    return;
  }

  // 新增：检查键盘高度，抑制全屏大键盘的误触发
  const keyboardHeight = Math.max(0, window.screen.height - window.innerHeight);
  if (keyboardHeight > 300) {
    return;
  }

  // 检查是否有内容
  if (hasNoteDialogContent()) {
    return;
  }

  // 防抖检查：3 秒内不重复弹
  const timeSinceLastShow = Date.now() - lastDialogShowTime;
  if (timeSinceLastShow < DIALOG_COOLDOWN_MS) {
    return;
  }

  // 弹出弹窗
  showOrReuseDialog();
}

/**
 * ③小窗和全屏：处理全模式下的弹窗逻辑
 * 无论小窗还是全屏都弹窗
 */
function handleBothModesMode() {
  // 键盘开着（用户正在编辑页面）时不弹窗，防止编辑页面锁屏→开屏误触
  const keyboardHeight = Math.max(0, window.screen.height - window.innerHeight);
  if (keyboardHeight > 300) {
    return;
  }

  // 检查是否有内容
  if (hasNoteDialogContent()) {
    return;
  }

  // 防抖检查：3 秒内不重复弹
  const timeSinceLastShow = Date.now() - lastDialogShowTime;
  if (timeSinceLastShow < DIALOG_COOLDOWN_MS) {
    return;
  }

  // 弹出弹窗（无论小窗还是全屏）
  showOrReuseDialog();
}

/**
 * 处理前后台切换
 * 新方案：
 * - 切后台：弹出弹窗
 * - 切前台：检测是否是小窗，如果是则弹出弹窗
 */
function handleVisibilityChange() {
  // 只在移动端处理
  if (!isMobileDevice() || !pluginInstance) {
    return;
  }

  // 图片选择器激活期间，跳过一键记事弹窗（防止选择图片切回时误触发）
  if ((window as any).__imagePickerActive) {
    return;
  }

  // 获取弹窗配置（缺省为 'disabled'：自启动需用户主动开启）
  const popupConfig = pluginInstance.mobileFeatureConfig?.popupConfig || 'disabled';

  // ========== 切后台时：弹出弹窗 ==========
  if (document.hidden) {
    // 记录弹窗输入框是否正有焦点（切回前台时据此决定是否恢复输入法）
    wasQuickNoteInputFocused = isNoteDialogShowing &&
      !!getActiveQuickNoteInput()?.element?.contains(document.activeElement);

    // 遮盖输入区：切后台时在 noteSection 上盖一层同色遮罩，
    // 防止切回前台时键盘关闭→重开导致内容在布局变化期间溢出到输入框外面
    if (isNoteDialogShowing) {
      const noteDialog = document.getElementById('quick-note-dialog') || document.getElementById('quick-note-dialog-desktop');
      const noteSection = noteDialog?.querySelector('.toolbar-customizer-qnote-input')?.parentElement as HTMLElement | null;
      if (noteSection) {
        const isDark = isSiyuanDarkMode();
        const mask = document.createElement('div');
        mask.id = 'quick-note-layout-mask';
        mask.style.cssText = [
          'position: absolute',
          'inset: 0',
          `background: ${isDark ? '#1e1e1e' : 'white'}`,
          'z-index: 100',
          'pointer-events: none',
          'border-radius: 10px',
        ].join(';');
        noteSection.style.position = 'relative';
        noteSection.appendChild(mask);
      }
    }

    // 保存光标位置，用于切回前台时恢复
    if (wasQuickNoteInputFocused) {
      const inputHandle = getActiveQuickNoteInput();
      if (inputHandle?.isPlainTextarea()) {
        const textarea = inputHandle.element.querySelector('textarea');
        if (textarea) {
          savedCursorPos = { start: textarea.selectionStart ?? textarea.value.length, end: textarea.selectionEnd ?? textarea.value.length };
        }
      } else if (inputHandle) {
        // 块格式：保存 Selection Range
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          if (inputHandle.element.contains(range.commonAncestorContainer)) {
            savedBlockRange = range.cloneRange();
          }
        }
      }
    }

    // 根据配置调用不同的处理函数
    if (popupConfig === 'smallWindowOnly') {
      // ②只在小窗模式：使用小窗模式专用函数
      handleSmallWindowOnlyMode();
    } else if (popupConfig === 'bothModes') {
      // ③小窗和全屏：使用全模式函数
      handleBothModesMode();
    }
    // disabled 模式不做任何处理
    return;
  }

  // ========== 切前台时 ==========
  if (!document.hidden) {
    // 弹窗正在显示时，根据开关恢复输入框焦点
    const shouldRestoreFocus = wasQuickNoteInputFocused
      ? pluginInstance?.mobileFeatureConfig?.quickNoteAutoFocusRestore !== false
      : needsInitialFocus
        ? pluginInstance?.mobileFeatureConfig?.quickNoteAutoFocusFirstPopup !== false
        : false;
    if (isNoteDialogShowing && shouldRestoreFocus) {
      wasQuickNoteInputFocused = false;
      needsInitialFocus = false;
      const pos = savedCursorPos;
      savedCursorPos = null;
      const range = savedBlockRange;
      savedBlockRange = null;
      setTimeout(() => {
        const handle = getActiveQuickNoteInput();
        if (handle) {
          handle.focus();
          if (pos && handle.isPlainTextarea()) {
            // 恢复光标位置（纯文本格式）
            const textarea = handle.element.querySelector('textarea');
            if (textarea) {
              textarea.setSelectionRange(pos.start, pos.end);
            }
          } else if (range && !handle.isPlainTextarea()) {
            // 恢复光标位置（块格式 contenteditable）
            // 手机端 focusBlockEditable 有 50ms 延迟，需等 editEl.focus() 执行后再恢复
            const restoreRange = () => {
              const sel = window.getSelection();
              if (sel) {
                sel.removeAllRanges();
                sel.addRange(range);
              }
            };
            if (isMobileDevice()) {
              setTimeout(restoreRange, 60);
            } else {
              restoreRange();
            }
          }
        }
        // 键盘弹起后移除输入区遮罩
        setTimeout(() => {
          const mask = document.getElementById('quick-note-layout-mask');
          if (mask) {
            mask.remove();
          }
        }, 200);
      }, 100);
    } else if (isNoteDialogShowing) {
      // 不需要恢复焦点，直接移除遮罩
      const mask = document.getElementById('quick-note-layout-mask');
      if (mask) {
        mask.remove();
      }
    }

    // 小窗模式：延迟检测是否需要弹窗
    if (popupConfig === 'smallWindowOnly') {
      setTimeout(() => {
        const isSmallWindow = checkIsSmallWindowMode();
        if (isSmallWindow) {
          handleSmallWindowOnlyMode();
        }
      }, 400);
    }

    // ===== 工具栏自愈：杀后台冷启动后胶囊/底部工具栏可能丢失 =====
    // 思源被系统杀掉重新启动时，onLayoutReady 里 .protyle-breadcrumb 可能还没渲染，
    // setupToolbar 错过窗口后没有任何兜底（eventBus 也可能已在监听前发完），导致胶囊永久消失。
    // 这里在"切回前台"时检查一次：若 breadcrumb 已出现但缺 data-input-method，立即重建。
    // 这不属于 README v3.3.1 提到的"复杂检测逻辑"（那种是周期性轮询/冻结状态判断），
    // 仅是切前台这一明确事件上的轻量状态自愈，且只在确实丢失时才动手。
    try {
      const breadcrumb = document.querySelector('.protyle-breadcrumb:not(.protyle-breadcrumb__bar)')
        || document.querySelector('.protyle-breadcrumb__bar');
      if (breadcrumb) {
        const hasInputMethod = (breadcrumb as HTMLElement).hasAttribute('data-input-method');
        // 顶部模式 breadcrumb 不带 data-input-method（设计如此），通过 body class 区分
        const isTopMode = document.body.classList.contains('siyuan-toolbar-top-mode');
        if (!hasInputMethod && !isTopMode) {
          setTimeout(() => {
            pluginInstance?.reinitMobileToolbarIfMissing?.();
          }, 300);  // 让思源先恢复完 UI 状态
        }
      }
    } catch {
      // 自愈失败不应影响一键记事弹窗的正常流程
    }
  }
}

/**
 * 检查是否为小窗模式
 * 修复版：只用高度判断，因为宽度在小窗模式下不会变化
 */
function checkIsSmallWindowMode(): boolean {
  const currentHeight = window.innerHeight;
  const screenHeight = window.screen.height;
  const heightRatio = currentHeight / screenHeight;

  // 使用 visualViewport 获取更精确的可见高度
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const visualHeight = vv.height;
    const visualHeightRatio = visualHeight / screenHeight;

    // 修复：用屏幕高度减去当前高度判断键盘
    const keyboardHeight = Math.max(0, screenHeight - currentHeight);
    const isKeyboardOpen = keyboardHeight > 200;

    if (isKeyboardOpen) {
      // 键盘弹出时：也只看高度比例
      return visualHeightRatio < 0.80;
    } else {
      // 无键盘时：只看高度比例
      return visualHeightRatio < 0.80;
    }
  } else {
    // 降级：浏览器不支持 visualViewport，使用普通高度比
    return heightRatio < 0.80;
  }
}

/**
 * 弹出或复用弹窗
 * 如果弹窗已存在，复用（不清空内容）
 * 如果弹窗不存在，弹出新弹窗
 */
function showOrReuseDialog() {
  const existingDialog = document.getElementById('quick-note-dialog');
  if (existingDialog) {
    // 弹窗已存在，复用（不清空内容）
    lastDialogShowTime = Date.now();
    return;
  }

  // 弹出新弹窗
  showSmallWindowTip();
  lastDialogShowTime = Date.now();
}

/**
 * 初始化小窗模式检测器
 * 新方案：监听切后台事件，触发弹窗
 */
export function initSmallWindowDetector(): void {
  // 清除可能存在的可见性变化监听器
  if (visibilityChangeListener) {
    document.removeEventListener('visibilitychange', visibilityChangeListener);
    visibilityChangeListener = null;
  }

  // 清除高度变化检测定时器（向后兼容）
  if (heightCheckTimer) {
    clearInterval(heightCheckTimer);
    heightCheckTimer = null;
  }

  // 获取当前配置（缺省为 'disabled'：自启动需用户主动开启）
  const popupConfig = pluginInstance?.mobileFeatureConfig?.popupConfig || 'disabled';

  // 如果是 disabled 模式，不做任何初始化
  if (popupConfig === 'disabled') {
    return;
  }

  // 重置弹窗显示状态
  lastDialogShowTime = 0;

  // 添加可见性变化监听器（用于检测前后台切换）- ②和③都需要
  visibilityChangeListener = handleVisibilityChange;
  document.addEventListener('visibilitychange', visibilityChangeListener);

  // 不再需要持续性定时器，改为切前台时主动检测一次
  // 配置②（smallWindowOnly）会在切前台时检测是否是小窗模式
}

/**
 * 清除小窗模式检测器
 * 移除所有事件监听器和定时器
 */
export function clearSmallWindowDetector(): void {
  // 清除定时器（防止插件卸载后仍执行）
  if (dialogFocusTimer) {
    clearTimeout(dialogFocusTimer);
    dialogFocusTimer = null;
  }
  if (dialogBuiltinCloseTimer) {
    clearTimeout(dialogBuiltinCloseTimer);
    dialogBuiltinCloseTimer = null;
  }
  if (heightCheckTimer) {
    clearInterval(heightCheckTimer);
    heightCheckTimer = null;
  }

  // 清理金句 overlay
  if (quoteOverlayCleanup) {
    quoteOverlayCleanup()
    quoteOverlayCleanup = null
  }

  // 清除可见性变化监听器
  if (visibilityChangeListener) {
    document.removeEventListener('visibilitychange', visibilityChangeListener);
    visibilityChangeListener = null;
  }

  // 清理残留的弹窗 DOM（块格式须先 cancelDraft 再 destroy）
  void (async () => {
    try {
      await cancelQuickNoteDialog(getActiveQuickNoteInput());
    } catch {
      // ignore
    }
    try {
      destroyActiveQuickNoteInput();
    } catch {
      // ignore
    }
    document.getElementById('quick-note-dialog')?.remove();
    document.getElementById('quick-note-dialog-desktop')?.remove();
    isNoteDialogShowing = false;
    isQuickNoteDialogMinimized = false;
  })();

  // 清理残留的滚动条样式元素
  const textareaScrollbarStyle = document.getElementById('quick-note-textarea-scrollbar-style');
  if (textareaScrollbarStyle) {
    textareaScrollbarStyle.remove();
  }
  const buttonsScrollbarStyle = document.getElementById('quick-note-buttons-scrollbar-style');
  if (buttonsScrollbarStyle) {
    buttonsScrollbarStyle.remove();
  }

  // 清理残留的 placeholder 样式元素
  const placeholderStyle = document.getElementById('quick-note-mobile-placeholder-style');
  if (placeholderStyle) {
    placeholderStyle.remove();
  }

  // 重置状态变量
  lastDialogShowTime = 0;
  dialogOpenTime = 0;
  isNoteDialogShowing = false;
  isQuickNoteDialogMinimized = false;
}

/**
 * 获取应用前后台状态
 * 返回应用当前是在前台还是后台
 */
export function getAppVisibilityStatus(): { isVisible: boolean, status: string } {
  const isVisible = isAppInForeground();
  return {
    isVisible,
    status: isVisible
      ? t('windowDetector.visibility.foreground', undefined, '前台')
      : t('windowDetector.visibility.background', undefined, '后台')
  };
}

export function getAppForegroundStatus(): boolean {
  return isAppInForeground();
}

// 备选方案：直接使用 API 创建文档
function useApiFallback(notebookId: string, siyuan: any) {
  const notebookIdToUse = notebookId || (siyuan.notebooks?.[0]?.id) || '0';
  
  siyuan.fetchPost('/api/filetree/createDocWithMd', {
    notebook: notebookIdToUse,
    path: `/temp/快速记事_${Date.now()}.sy`,
    markdown: ''
  }, (response: any) => {
    if (response.code === 0) {
      // 在新窗口中打开文档
      siyuan.openWindow({
        doc: { id: response.data.id }
      });
    } else {
      // 最后的降级方案（使用移动端弹窗）
      showNoteInputDialogMobile(notebookId);
    }
  });
}

// 导出函数供其他模块使用
export { showSmallWindowTip, showSiyuanEditorDialog, shouldUseQuickNoteFloatWindow };

/**
 * 从主工具栏触发 Lifelog 模式（打开记事弹窗并切换）
 */
export function triggerLifelogQuickNote(buttonConfig: any): void {
  if (!buttonConfig.lifeLogNotebookId) {
    Notify.showErrorCommandCannotExecute(t('quickNote.configureNotebook', undefined, '请先配置笔记本ID'));
    return;
  }
  pendingLifelogConfig = buttonConfig;
  const nbId = buttonConfig.lifeLogNotebookId;
  void showNoteInputDialogMobile(nbId);
}

// 防抖：全局快捷键可能短时间内触发多次，导致先最小化再立刻弹出
let lastToggleTimestamp = 0;
const TOGGLE_DEBOUNCE_MS = 150;

/** 电脑端：全局快捷键 / 按钮 — 纯文本悬浮窗 或 块格式 openWindow */
export async function triggerDesktopQuickNoteCapture(isFromButton = false): Promise<void> {
  if (isMobileDevice()) return;
  // 防抖：全局快捷键走防抖，按钮不限制（按钮连续点击是用户有意操作）
  if (!isFromButton) {
    const now = Date.now();
    if (now - lastToggleTimestamp < TOGGLE_DEBOUNCE_MS) return;
    lastToggleTimestamp = now;
  }
  if (pluginInstance?.desktopFeatureConfig?.disableCustomButtons) return;

  const captureSettings = getDesktopQuickNoteCaptureSettings();
  if (!captureSettings.globalCaptureEnabled && !isFromButton) return;

  if (shouldUseDesktopQuickNoteBlockWindow(isFromButton)) {
    await toggleDesktopQuickNoteBlockWindow(isFromButton)
    return
  }

  const source = isFromButton ? 'button' : 'globalHotkey';
  if (!shouldUseQuickNoteFloatWindow(source)) {
    if (isFromButton) {
      await showSmallWindowTip();
    }
    return;
  }
  toggleQuickNoteFloatWindow(isFromButton);
}

/** 电脑端：全局快捷键唤起一键记事（思源可处于后台，进程需保持运行） */
export async function triggerDesktopQuickNoteGlobalCapture(): Promise<void> {
  await triggerDesktopQuickNoteCapture(false);
}

/** 悬浮窗保存：纯文本写入日记/文档（块格式在独立窗中不适用） */
export async function saveQuickNotePlainTextFromFloat(
  text: string,
  isFromButton: boolean,
): Promise<QuickNoteFloatSaveResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, message: t('quickNote.emptyContent', undefined, '请输入内容') };
  }

  // 保存回调发生在 executeQuickNote 的 finally 恢复临时配置之后，
  // 按钮级覆盖的目标必须在悬浮窗打开时快照，不能在这里重新解析
  const { notebookId, documentId, saveType, insertPosition } =
    getQuickNoteFloatSaveTarget() ?? resolveQuickNoteTargetConfig(isFromButton);

  if (saveType === 'document' && !documentId) {
    return { ok: false, message: t('quickNote.configureDocumentInSettings', undefined, '请先在设置中配置文档 ID') };
  }
  if (saveType === 'daily' && !notebookId) {
    return { ok: false, message: t('quickNote.configureNotebookInSettings', undefined, '请先在设置中配置笔记本 ID') };
  }

  try {
    const ok = await saveQuickNoteContent(
      { format: 'plain', markdown: trimmed },
      { saveType, notebookId, documentId, insertPosition },
    );
    if (!ok) {
      return { ok: false, message: t('quickNote.saveFailedRetry', undefined, '保存失败，请重试') };
    }

    const captureSettings = getDesktopQuickNoteCaptureSettings();
    if (captureSettings.minimizeAfterSend) {
      minimizeSiyuanMainWindow();
    }

    return {
      ok: true,
      message: saveType === 'document'
        ? t('quickNote.savedToDocument', undefined, '✅ 内容已追加到文档')
        : t('quickNote.saved', undefined, '✅ 记事已保存'),
      clear: true,
    };
  } catch {
    return { ok: false, message: t('quickNote.saveFailedRetry', undefined, '保存失败，请重试') };
  }
}

export function getQuickNoteFloatTitle(isFromButton: boolean): string {
  const { documentId, saveType } = resolveQuickNoteTargetConfig(isFromButton);
  if (saveType === 'document' && documentId) return t('quickNote.float.appendTitle', undefined, '⚡ 快速追加到文档');
  return t('quickNote.float.title', undefined, '⚡ 快速记事');
}

export function getQuickNoteFloatPlaceholder(isFromButton: boolean): string {
  const { documentId, saveType } = resolveQuickNoteTargetConfig(isFromButton);
  if (saveType === 'document' && documentId) {
    return t('quickNote.placeholder.appendDocument', undefined, '请输入要追加到文档的内容...');
  }
  return t('quickNote.placeholder.daily', undefined, '请输入您的日记内容...');
}