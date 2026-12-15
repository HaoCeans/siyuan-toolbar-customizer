/**
 * 手机端 TTS 面板 — Apple 风格
 *
 * 不依赖浏览器 SpeechSynthesis，不依赖 WebSocket
 * 纯 HTTP API + <audio> + Blob URL 播放，任何 WebView 都能用
 */

import { logger } from '@/utils/logger'
import { t } from '../i18n/runtime'
import { applyFloatPanelBackground, observeSiYuanThemeMode } from '../ui/floatPanelBackground'
import * as Notify from '../notification'
import { showMessage } from 'siyuan'
import { navigateToAdjacentDoc } from '../ui/mobileDocNav'
import { getCurrentDocId, type ParagraphInfo } from './ttsEngine'
import { buildPreparedTtsCacheKey, hashPreparedTtsContent, type PreparedCacheDescriptor, type PreparedTtsCacheEntry } from './preparedTtsCache'
import { pluginInstance } from '../toolbarManager'
import {
  getHttpTTSEngine, destroyHttpTTSEngine,
  SF_VOICES, getTTSSettings, saveTTSSettings, getSFAPIConfig, saveSFAPIConfig,
  ensureHighlightStyle, type TTSController, TTS_REPEAT_MAX,
  PREPARED_TTS_SYNTHESIS_SCHEMA_VERSION, PREPARED_TTS_PARAGRAPH_SCHEMA_VERSION,
  PREPARED_TTS_WAV_SCHEMA_VERSION, SF_TTS_MODEL,
} from './httpTtsEngine'
import { createIconButton, updateButtonIcon, injectSliderStyles, removeSliderStyles, lucideSvg, createRepeatButton, syncRepeatButton } from './ttsIconHelper'
import { createAppleSelectEl, type AppleSelectEl } from './appleSelect'
import { getEdgeTTSEngine, destroyEdgeTTSEngine, EDGE_TTS_VOICES, isSupportedEdgeVoice } from './edgeTtsEngine'
import { createRepeatSliderRow, createReadDirectionRow } from './ttsRepeatSetting'
import { createParagraphPicker, createRangeLocateButton, linkParagraphPickers, locateVisibleRangeInto, type ParagraphPicker } from './ttsRangePicker'
import { setPlaybackRange, resetPlaybackRange, formatRangeProgress } from './ttsPlaybackRange'
import { rememberTtsRange, restoreTtsRange } from './ttsRangeMemory'

// ═══════════════════════════════════════════════════════════════
// 手机端 UI
// ═══════════════════════════════════════════════════════════════

let overlay: HTMLElement | null = null
let bar: HTMLElement | null = null
let barEngine: TTSController | null = null
let panelThemeUnsub: (() => void) | null = null
let barThemeUnsub: (() => void) | null = null
let docChangeUnsub: (() => void) | null = null

type HttpTTSEngine = ReturnType<typeof getHttpTTSEngine>
type AutoReadAction = 'stop' | 'next' | 'prev' | 'repeat'
type PrepareProgress = { current: number; total: number; paragraphIndex: number }
/** 支持「息屏/后台准备」的引擎（免费 HTTP、硅基流动、Edge 在线） */
interface PreparedTTSEngine extends TTSController {
  getParagraphs(): ParagraphInfo[]
  extractParagraphsAsync(): Promise<number>
  speak(startParagraph?: number, endParagraph?: number): boolean
  prepareAudio(
    start: number,
    end: number | undefined,
    onProgress: (progress: PrepareProgress) => void,
    trailingText?: string,
    descriptor?: PreparedCacheDescriptor,
  ): Promise<PreparedTtsCacheEntry | void>
  speakPrepared(cacheKey?: string): Promise<boolean>
  clearPreparedAudio(): void
  clearPreparedCache(cacheKey: string): Promise<boolean>
  hasPreparedAudioFor(cacheKey: string): Promise<boolean>
}
/** @deprecated 兼容旧命名 */
type PreparedHttpTTSEngine = PreparedTTSEngine

let mobilePanelGeneration = 0
let playbackContinuationGeneration = 0

const SILICON_FLOW_MODEL = SF_TTS_MODEL

function buildPanelDescriptor(engine: { getParagraphs(): ParagraphInfo[] }, start: number, end: number | undefined, mode: 'free' | 'api', speed: number, speaker: string | number, action: AutoReadAction, trailingText?: string): PreparedCacheDescriptor {
  const paragraphs = engine.getParagraphs()
  const lastParagraph = Math.max(0, paragraphs.length - 1)
  const resolvedStart = Math.max(0, Math.min(start, lastParagraph))
  const resolvedEnd = Math.max(resolvedStart, Math.min(end ?? lastParagraph, lastParagraph))
  const selectedText = paragraphs
    .slice(resolvedStart, resolvedEnd + 1)
    .map(p => p.text)
  return {
    docId: getCurrentDocId(),
    contentHash: hashPreparedTtsContent(JSON.stringify(selectedText)),
    mode,
    provider: mode === 'api' ? 'siliconflow' : 'baidu-youdao-fallback',
    model: mode === 'api' ? SILICON_FLOW_MODEL : 'free-http-pipeline-v1',
    synthesisSchemaVersion: PREPARED_TTS_SYNTHESIS_SCHEMA_VERSION,
    paragraphSchemaVersion: PREPARED_TTS_PARAGRAPH_SCHEMA_VERSION,
    wavSchemaVersion: PREPARED_TTS_WAV_SCHEMA_VERSION,
    speed,
    speaker,
    start: resolvedStart,
    end: resolvedEnd,
    autoReadAction: action,
    trailingText,
  }
}

function engineHasPrepared(engine: PreparedTTSEngine, key: string): Promise<boolean> {
  return engine.hasPreparedAudioFor(key)
}

/** 朗读完成后动作：'stop' 停止 / 'next' 下一篇 / 'prev' 上一篇 / 'repeat' 重复当前范围 */
let autoReadAction: 'stop' | 'next' | 'prev' | 'repeat' = 'stop'

// ─── 导出 ──

export async function showTTSOptionsMobile(): Promise<void> {
  logger.log('[TTS] showTTSOptionsMobile 被调用')
  ensureHighlightStyle()

  const engine = getHttpTTSEngine()
  const total = await engine.extractParagraphsAsync()
  logger.log(`[TTS] 提取段落: ${total} 段`)
  if (total === 0) { Notify.showErrorCommandCannotExecute(t('tts.noReadableContent', undefined, '当前页面没有可朗读的内容')); return }

  if (!engine.isIdle) { engine.stop(); removeBar() }
  showTTSPanel()
}

export function cleanupMobileTTS(): void {
  removeOverlay(); removeBar()
  destroyHttpTTSEngine()
  destroyEdgeTTSEngine()
  removeSliderStyles()
}

/** 引擎重新提取段落后，优先按块 id 找起始位置；找不到再退回调用方给的下标 */
function resolveStartIndexMobile(
  paragraphs: Array<{ nodeId?: string }>,
  anchorNodeId: string | undefined,
  fallback: number,
): number {
  if (anchorNodeId) {
    const index = paragraphs.findIndex(p => p.nodeId === anchorNodeId)
    if (index >= 0) return index
  }
  return Math.max(0, Math.min(fallback, Math.max(0, paragraphs.length - 1)))
}

/**
 * 块菜单入口：从指定段落开始朗读到末尾（不弹设置面板）。
 *
 * 沿用上次使用的引擎与参数（Edge / 免费 / 硅基流动；手机端无浏览器语音），
 * 播放条、上一段/下一段、每块重复、暂停/停止与面板路径一致。
 */
export async function startTTSFromParagraphMobile(
  startIndex: number,
  endIndex?: number,
  anchorNodeId?: string,
): Promise<void> {
  const settings = getTTSSettings()
  autoReadAction = (settings.autoReadAction || 'stop') as 'stop' | 'next' | 'prev' | 'repeat'

  const hasToken = !!getSFAPIConfig().apiKey
  // 与手机面板的默认模式一致：沿用上次；没填 Key 且从未选过 → Edge
  const mode = settings.lastMode === 'api' || settings.lastMode === 'free' || settings.lastMode === 'edge'
    ? settings.lastMode
    : (hasToken ? 'api' : 'edge')

  if (mode === 'edge') {
    stopInactiveTTSEngines('edge')
    const engine = getEdgeTTSEngine()
    const savedVoice = settings.edgeVoiceName || ''
    engine.setVoice(isSupportedEdgeVoice(savedVoice) ? savedVoice : EDGE_TTS_VOICES[0].name)
    engine.setRate(settings.edgeRate ?? 1.0)
    const continuationGeneration = ++playbackContinuationGeneration
    void (async () => {
      await engine.extractParagraphsAsync()
      if (continuationGeneration !== playbackContinuationGeneration) return
      const startP = resolveStartIndexMobile(engine.getParagraphs(), anchorNodeId, startIndex)
      installEdgePlaybackCallbacks(engine, continuationGeneration, () => { engine.speak(startP, endIndex) })
      createBar(engine)
      setPlaybackRange(startP, endIndex)
      engine.speak(startP, endIndex)
    })()
    return
  }

  stopInactiveTTSEngines('http')
  const engine = getHttpTTSEngine()
  if (mode === 'api' && hasToken) {
    engine.setSpeed(settings.apiSpeed ?? 1.0)
    engine.setSpeaker(settings.speaker)
    engine.setMode('api', getSFAPIConfig().apiKey)
    engine.setDirectFetch(false)
  } else {
    engine.setSpeed(settings.speed)
    engine.setSpeaker(4)
    engine.setMode('free')
  }
  await engine.extractParagraphsAsync()
  const startP = resolveStartIndexMobile(engine.getParagraphs(), anchorNodeId, startIndex)
  const continuationGeneration = ++playbackContinuationGeneration
  installPlaybackCallbacks(engine, continuationGeneration, () => { engine.speak(startP, endIndex) })
  createBar(engine)
  setPlaybackRange(startP, endIndex)
  engine.speak(startP, endIndex)
}

// ─── 面板 ──

function showTTSPanel(): void {
  mobilePanelGeneration++
  removeOverlay()
  injectSliderStyles()

  // 遮罩（毛玻璃）
  const ov = document.createElement('div')
  ov.id = 'tts-mobile-overlay'
  ov.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.3);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:flex;align-items:flex-end;justify-content:center;z-index:2000;'

  // 卡片（毛玻璃面板）
  const card = document.createElement('div')
  card.style.cssText = `
    border-radius:16px 16px 0 0;
    box-shadow:0 -8px 32px rgba(0,0,0,0.12),inset 0 1px 0 rgba(255,255,255,0.15);
    backdrop-filter:blur(40px) saturate(180%);-webkit-backdrop-filter:blur(40px) saturate(180%);
    width:100%;max-width:420px;padding:22px 20px 30px;
    color:var(--b3-theme-on-background);max-height:92vh;overflow-y:auto;
  `
  applyFloatPanelBackground(card, undefined, 0.85)
  panelThemeUnsub = observeSiYuanThemeMode(() => applyFloatPanelBackground(card, undefined, 0.85))
  card.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: false })

  // 标题（SVG 图标 + 文字）
  const header = document.createElement('div')
  header.style.cssText = `
    font-size:17px;font-weight:600;margin-bottom:16px;
    letter-spacing:-0.02em;
    display:flex;align-items:center;gap:8px;
  `
  header.innerHTML = `<span style="display:inline-flex;align-items:center;color:var(--b3-theme-primary)">${lucideSvg('volume-2', 20)}</span> ${t('tts.settings', undefined, '朗读设置')}`
  card.appendChild(header)

  // ── 模式切换（Apple 分段控件）──
  const savedConfig = getSFAPIConfig()
  const hasApiToken = !!savedConfig.apiKey
  let lastMode = getTTSSettings().lastMode
  // 一次性迁移：老版本没有 Edge，lastMode 里的 'free' 只是旧默认值（用户并未主动选过），
  // 这里统一迁到 edge；填过 API Key 的用户保持 api，之后用户手动切换会正常记住。
  if (!getTTSSettings().edgeDefaultMigrated) {
    if (lastMode !== 'api') lastMode = 'edge'
    saveTTSSettings({ edgeDefaultMigrated: true, lastMode })
  }
  // 默认模式：沿用上次；没填过 API Key 且从未选过 → Edge
  const defaultMode = lastMode === 'api' || lastMode === 'free' || lastMode === 'edge'
    ? lastMode
    : (hasApiToken ? 'api' : 'edge')

  const modeBar = document.createElement('div')
  modeBar.dataset.ttsModeBar = 'true'
  modeBar.style.cssText = `
    display:flex;
    background:color-mix(in srgb, var(--b3-theme-on-surface) 8%, transparent);
    border-radius:10px;padding:2px;gap:0;margin-bottom:16px;
  `

  const makeModeTab = (label: string): HTMLElement => {
    const tab = document.createElement('div')
    tab.textContent = label
    tab.style.cssText = `
      flex:1;padding:8px 0;border-radius:8px;text-align:center;
      font-size:12px;font-weight:500;letter-spacing:-0.01em;
      cursor:pointer;border:none;background:transparent;
      color:var(--b3-theme-on-background);
      transition:all 0.25s cubic-bezier(0.4,0,0.2,1);
      user-select:none;
    `
    return tab
  }

  // Edge 放第一：唯一能锁定音色的稳定通路（手机端经内核 WebSocket 代理）
  const modeEdge = makeModeTab(t('tts.mode.edge', undefined, 'Edge 在线'))
  const modeFree = makeModeTab(t('tts.mode.freeUnstable', undefined, '免费（不稳定）'))
  const modeApi = makeModeTab(t('tts.mode.siliconFlow', undefined, '硅基流动'))

  modeBar.appendChild(modeEdge)
  modeBar.appendChild(modeFree)
  modeBar.appendChild(modeApi)
  card.appendChild(modeBar)

  // ── 内容区 ──
  const content = document.createElement('div')
  card.appendChild(content)

  // ── 朗读完成后动作选择 ──
  const autoReadRow = document.createElement('div')
  autoReadRow.style.cssText = 'margin-top: 6px; margin-bottom: 8px;'
  const autoLabel = document.createElement('div')
  autoLabel.textContent = t('tts.afterReading', undefined, '朗读完成后')
  autoLabel.style.cssText = 'font-size:13px;margin-bottom:6px;opacity:0.6;font-weight:500;letter-spacing:-0.01em;'
  autoReadRow.appendChild(autoLabel)
  const autoSel = createAppleSelectEl({
    fontSize: '15px',
    padding: '10px 14px',
    width: '100%',
    rowPadding: '10px 14px',
  })
  const autoOpts: Array<{ v: string; t: string }> = [
    { v: 'stop', t: t('tts.stop', undefined, '停止') },
    { v: 'next', t: t('tts.autoNext', undefined, '自动继续朗读下一篇') },
    { v: 'prev', t: t('tts.autoPrevious', undefined, '自动继续朗读上一篇') },
    { v: 'repeat', t: t('tts.autoRepeat', undefined, '重复朗读') },
  ]
  for (const o of autoOpts) { const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.t; autoSel.appendChild(opt) }
  // 从已保存的设置恢复
  const savedAutoAction = getTTSSettings().autoReadAction || 'stop'
  autoSel.value = savedAutoAction
  autoReadAction = savedAutoAction
  autoReadRow.appendChild(autoSel)
  card.appendChild(autoReadRow)

  const modeTabs: Record<string, HTMLElement> = { edge: modeEdge, free: modeFree, api: modeApi }

  function activateMode(mode: string) {
    if (modeBar.dataset.locked === 'true') return
    const current = modeTabs[mode] ? mode : 'free'
    // Apple 分段控件：激活项浮起 + 阴影，非激活项半透明
    for (const [key, tab] of Object.entries(modeTabs)) {
      const active = key === current
      tab.style.background = active ? 'var(--b3-theme-surface)' : 'transparent'
      tab.style.opacity = active ? '1' : '0.55'
      tab.style.boxShadow = active ? '0 1px 3px rgba(0,0,0,0.08), 0 0 0 0.5px rgba(0,0,0,0.04)' : 'none'
    }

    // 切换即记住，下次打开弹窗停在上次看的模式
    if (getTTSSettings().lastMode !== current) saveTTSSettings({ lastMode: current })

    content.innerHTML = ''
    if (current === 'edge') renderEdgeContent(content, autoSel)
    else if (current === 'free') renderFreeContent(content, autoSel)
    else renderApiContent(content, autoSel)
  }

  bindTap(modeEdge, () => activateMode('edge'))
  bindTap(modeFree, () => activateMode('free'))
  bindTap(modeApi, () => activateMode('api'))

  ov.appendChild(card)
  ov.addEventListener('touchend', (e) => {
    if (e.target === ov && ov.dataset.locked !== 'true') {
      e.preventDefault()
      removeOverlay()
    }
  }, { passive: false })
  document.body.appendChild(ov)
  overlay = ov
  // 挂载后再渲染默认标签：与其他标签的渲染时机一致，避免子控件在游离 DOM 中初始化
  activateMode(defaultMode)
}

/** 朗读范围：起始块 / 结束块 两个滚动选择器（滚轮或上下滑动切换） */
function appendMobileRangePickers(container: HTMLElement): { start: ParagraphPicker; end: ParagraphPicker } {
  const paragraphs = getHttpTTSEngine().getParagraphs()
  const last = Math.max(0, paragraphs.length - 1)
  // 同一文档恢复上次选择的起始/结束块
  const saved = restoreTtsRange(getCurrentDocId(), paragraphs)

  const start = createParagraphPicker({ paragraphs, initial: saved?.start ?? 0, rowHeight: 28 })
  // 起始块标签行：右边放「定位」按钮，点击后起始/结束块 = 当前屏幕可见的块
  const startRow = document.createElement('div')
  startRow.style.cssText = 'margin-bottom:14px'
  const startLabelRow = document.createElement('div')
  startLabelRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;'
  const startLabel = document.createElement('div')
  startLabel.textContent = t('tts.startBlock', undefined, '起始块')
  startLabel.style.cssText = 'font-size:13px;opacity:0.6;font-weight:500;letter-spacing:-0.01em;'
  startLabelRow.appendChild(startLabel)
  startLabelRow.appendChild(createRangeLocateButton(() => {
    locateVisibleRangeInto(paragraphs, start, end, () => {
      Notify.showErrorCommandCannotExecute(t('tts.locateFailed', undefined, '未找到屏幕上可见的块'))
    })
  }))
  startRow.appendChild(startLabelRow)
  startRow.appendChild(start.element)
  container.appendChild(startRow)

  const endRow = makeRow(t('tts.endBlock', undefined, '结束块'))
  const end = createParagraphPicker({ paragraphs, initial: saved?.end ?? last, rowHeight: 28 })
  endRow.appendChild(end.element)
  container.appendChild(endRow)

  linkParagraphPickers(start, end, paragraphs.length)
  return { start, end }
}

/** Edge 在线模式面板（手机端经思源内核 WebSocket 代理连接微软语音服务） */
function renderEdgeContent(container: HTMLElement, autoSel?: AppleSelectEl): void {
  const settings = getTTSSettings()

  const hint = document.createElement('div')
  hint.style.cssText = 'font-size:11px;opacity:0.5;margin-bottom:14px;letter-spacing:-0.01em;'
  hint.textContent = t('tts.edgeMobileHint', undefined, '微软 Edge 语音，音色稳定可锁定；在线合成需要联网（经思源内核转发）')
  container.appendChild(hint)

  // 音色：与「硅基流动」模式相同的下拉弹层（appleSelect）
  const voiceRow = makeRow(t('tts.voice', undefined, '语音'))
  const voiceSel = makeSelect(EDGE_TTS_VOICES.map(v => ({ v: v.name, t: v.displayName })))
  const savedVoice = settings.edgeVoiceName || ''
  voiceSel.value = isSupportedEdgeVoice(savedVoice) ? savedVoice : EDGE_TTS_VOICES[0].name
  voiceRow.appendChild(voiceSel)
  container.appendChild(voiceRow)

  // 每块朗读（在语速上方；松手写盘，播放时生效）
  container.appendChild(createRepeatSliderRow('mobile').row)
  container.appendChild(createReadDirectionRow('mobile'))

  // 语速
  const rateRow = makeRow(t('tts.rate', undefined, '语速'))
  const rateBox = document.createElement('div')
  rateBox.style.cssText = 'display:flex;align-items:center;gap:8px'
  const rateSlider = document.createElement('input')
  const savedRate = settings.edgeRate ?? 1.0
  rateSlider.type = 'range'; rateSlider.min = '0.5'; rateSlider.max = '2.0'
  rateSlider.step = '0.1'; rateSlider.value = String(savedRate); rateSlider.style.cssText = 'flex:1'
  const rateLabel = document.createElement('span')
  rateLabel.textContent = parseFloat(rateSlider.value).toFixed(1) + 'x'
  rateLabel.style.cssText = 'min-width:36px;text-align:right;font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;'
  rateSlider.oninput = () => { rateLabel.textContent = parseFloat(rateSlider.value).toFixed(1) + 'x' }
  rateBox.appendChild(rateSlider); rateBox.appendChild(rateLabel)
  rateRow.appendChild(rateBox)
  container.appendChild(rateRow)

  // 朗读范围（起始块 → 结束块，滚轮/上下滑动选择）
  const range = appendMobileRangePickers(container)

  // 按钮
  const btns = makeBtnRow()
  bindTap(btns.cancel, () => removeOverlay())
  bindTap(btns.confirm, () => {
    autoReadAction = (autoSel?.value || 'stop') as 'stop' | 'next' | 'prev' | 'repeat'
    const voice = voiceSel.value || EDGE_TTS_VOICES[0].name
    const rate = parseFloat(rateSlider.value)
    saveTTSSettings({ autoReadAction, edgeVoiceName: voice, edgeRate: rate, lastMode: 'edge' })

    const startP = range.start.getValue()
    const endP = range.end.getValue()
    rememberTtsRange(getCurrentDocId(), getHttpTTSEngine().getParagraphs(), startP, endP)
    removeOverlay()
    startEdgePlayback(voice, rate, startP, endP)
  })
  container.appendChild(btns.wrap)
}

/** 免费模式面板 */
function renderFreeContent(container: HTMLElement, autoSel?: AppleSelectEl): void {
  const settings = getTTSSettings()

  const hint = document.createElement('div')
  hint.style.cssText = 'font-size:11px;opacity:0.5;margin-bottom:14px;letter-spacing:-0.01em;'
  hint.textContent = t('tts.baiduFreeMobileHint', undefined, '使用百度翻译接口，免费但可能随时失效。音色需切换到「百度API」模式')
  container.appendChild(hint)

  // 每块朗读（在语速上方；松手写盘，播放时生效）
  container.appendChild(createRepeatSliderRow('mobile').row)
  container.appendChild(createReadDirectionRow('mobile'))

  // 语速
  const rateRow = makeRow(t('tts.rate', undefined, '语速'))
  const rateBox = document.createElement('div')
  rateBox.style.cssText = 'display:flex;align-items:center;gap:8px'
  const rateSlider = document.createElement('input')
  rateSlider.type = 'range'; rateSlider.min = '0'; rateSlider.max = '15'
  rateSlider.step = '1'; rateSlider.value = String(settings.speed); rateSlider.style.cssText = 'flex:1'
  const rateLabel = document.createElement('span')
  rateLabel.textContent = String(settings.speed)
  rateLabel.style.cssText = 'min-width:36px;text-align:right;font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;'
  rateSlider.oninput = () => { rateLabel.textContent = rateSlider.value }
  rateBox.appendChild(rateSlider); rateBox.appendChild(rateLabel)
  rateRow.appendChild(rateBox)
  container.appendChild(rateRow)

  // 朗读范围（起始块 → 结束块，滚轮/上下滑动选择）
  const range = appendMobileRangePickers(container)

  // 按钮
  const btns = makeBtnRow()
  bindTap(btns.cancel, () => removeOverlay())
  bindTap(btns.confirm, async () => {
    autoReadAction = (autoSel?.value || 'stop') as 'stop' | 'next' | 'prev' | 'repeat'
    saveTTSSettings({ autoReadAction })
    const speed = parseInt(rateSlider.value)
    saveTTSSettings({ speed, lastMode: 'free' })

    const startP = range.start.getValue()
    const endP = range.end.getValue()
    rememberTtsRange(getCurrentDocId(), getHttpTTSEngine().getParagraphs(), startP, endP)
    removeOverlay()
    stopInactiveTTSEngines('http')

    const engine = getHttpTTSEngine()
    engine.setSpeed(speed)
    engine.setSpeaker(4)
    engine.setMode('free')
    await engine.extractParagraphsAsync()

    const action = autoReadAction
    const descriptor = buildPanelDescriptor(engine, startP, endP, 'free', speed, 4, action, action === 'stop' ? t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成') : undefined)
    const cacheKey = buildPreparedTtsCacheKey(descriptor)
    const continuationGeneration = ++playbackContinuationGeneration
    setPlaybackRange(descriptor.start, descriptor.end)
    if (await engineHasPrepared(engine as PreparedHttpTTSEngine, cacheKey)) {
      if (continuationGeneration !== playbackContinuationGeneration) return
      installPlaybackCallbacks(engine, continuationGeneration, () => (engine as PreparedHttpTTSEngine).speakPrepared(cacheKey))
      createBar(engine)
      if (await (engine as PreparedHttpTTSEngine).speakPrepared(cacheKey)) {
        return
      }
      if (continuationGeneration !== playbackContinuationGeneration) return
      removeBar()
    }
    if (continuationGeneration !== playbackContinuationGeneration) return
    installPlaybackCallbacks(engine, continuationGeneration, () => { engine.speak(descriptor.start, descriptor.end) })
    createBar(engine)
    engine.speak(descriptor.start, descriptor.end)
  })
  appendPrepareButton(container, autoSel, () => ({ start: range.start.getValue(), end: range.end.getValue() }), () => {
    const speed = parseInt(rateSlider.value)
    saveTTSSettings({ speed, lastMode: 'free' })
    const engine = getHttpTTSEngine()
    engine.setSpeed(speed)
    engine.setSpeaker(4)
    engine.setMode('free')
    return engine as PreparedTTSEngine
  }, (engine, startP, endP, action) => buildPanelDescriptor(
    engine, startP, endP, 'free', parseInt(rateSlider.value), 4, action,
    action === 'stop' ? t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成') : undefined,
  ), (engine, continuationGeneration, restart) => {
    installPlaybackCallbacks(engine as HttpTTSEngine, continuationGeneration, restart)
  })
  container.appendChild(btns.wrap)
}

/** 硅基流动 API 模式面板 */
function renderApiContent(container: HTMLElement, autoSel?: AppleSelectEl): void {
  const cfg = getSFAPIConfig()
  const settings = getTTSSettings()

  // 说明 + 链接
  const hintRow = document.createElement('div')
  hintRow.style.cssText = 'margin-bottom:14px'
  const hint = document.createElement('div')
  hint.style.cssText = 'font-size:11px;opacity:0.5;margin-bottom:8px;letter-spacing:-0.01em;'
  hint.textContent = t('tts.siliconFlowHint', undefined, '硅基流动 CosyVoice2 语音合成，中文质量高，约 ¥50/百万字符')
  hintRow.appendChild(hint)
  const link = document.createElement('a')
  link.href = 'https://cloud.siliconflow.cn/account/ak'
  link.target = '_blank'
  link.textContent = t('tts.getApiKey', undefined, '前往获取 API Key →')
  link.style.cssText = `
    display:inline-block;font-size:13px;
    color:var(--b3-theme-primary);
    text-decoration:none;
    font-weight:500;letter-spacing:-0.01em;
    padding:4px 0;margin-bottom:4px;
    border-bottom:1px solid color-mix(in srgb, var(--b3-theme-primary) 30%, transparent);
  `
  hintRow.appendChild(link)
  container.appendChild(hintRow)

  // API Key 输入
  const keyRow = makeRow('API Key')
  const keyInput = document.createElement('input')
  keyInput.type = 'text'
  keyInput.value = cfg.apiKey
  keyInput.placeholder = t('tts.apiKeyPlaceholder', undefined, '粘贴硅基流动 API Key（sk-xxx）')
  keyInput.style.cssText = `
    width:100%;padding:10px 14px;border-radius:10px;
    border:none;
    background:color-mix(in srgb, var(--b3-theme-on-surface) 6%, transparent);
    color:var(--b3-theme-on-background);font-size:13px;
    letter-spacing:-0.01em;outline:none;
  `
  keyRow.appendChild(keyInput)
  container.appendChild(keyRow)

  // 音色
  const speakerRow = makeRow(t('tts.timbre', undefined, '音色'))
  const speakerSel = makeSelect(SF_VOICES)
  speakerSel.value = settings.speaker
  speakerRow.appendChild(speakerSel)
  container.appendChild(speakerRow)

  // 每块朗读（在语速上方；松手写盘，播放时生效）
  container.appendChild(createRepeatSliderRow('mobile').row)
  container.appendChild(createReadDirectionRow('mobile'))

  // 语速
  const rateRow = makeRow(t('tts.rate', undefined, '语速'))
  const rateBox = document.createElement('div')
  rateBox.style.cssText = 'display:flex;align-items:center;gap:8px'
  const rateSlider = document.createElement('input')
  rateSlider.type = 'range'; rateSlider.min = '0.5'; rateSlider.max = '2.0'
  rateSlider.step = '0.1'; rateSlider.value = String(settings.apiSpeed ?? 1.0); rateSlider.style.cssText = 'flex:1'
  const rateLabel = document.createElement('span')
  rateLabel.textContent = parseFloat(rateSlider.value).toFixed(1) + 'x'
  rateLabel.style.cssText = 'min-width:36px;text-align:right;font-size:13px;font-weight:500;font-variant-numeric:tabular-nums;'
  rateSlider.oninput = () => { rateLabel.textContent = parseFloat(rateSlider.value).toFixed(1) + 'x' }
  rateBox.appendChild(rateSlider); rateBox.appendChild(rateLabel)
  rateRow.appendChild(rateBox)
  container.appendChild(rateRow)

  // 朗读范围（起始块 → 结束块，滚轮/上下滑动选择）
  const range = appendMobileRangePickers(container)

  // 按钮
  const btns = makeBtnRow()
  bindTap(btns.cancel, () => removeOverlay())
  bindTap(btns.confirm, async () => {
    autoReadAction = (autoSel?.value || 'stop') as 'stop' | 'next' | 'prev' | 'repeat'
    saveTTSSettings({ autoReadAction })
    const apiKey = keyInput.value.trim()
    if (!apiKey) { Notify.showErrorCommandCannotExecute(t('tts.enterApiKey', undefined, '请填写 API Key')); return }

    const speed = parseFloat(rateSlider.value)
    const speaker = speakerSel.value
    saveSFAPIConfig({ apiKey })
    saveTTSSettings({ apiSpeed: speed, speaker, lastMode: 'api' })

    const startP = range.start.getValue()
    const endP = range.end.getValue()
    rememberTtsRange(getCurrentDocId(), getHttpTTSEngine().getParagraphs(), startP, endP)
    removeOverlay()
    stopInactiveTTSEngines('http')

    const engine = getHttpTTSEngine()
    engine.setSpeed(speed)
    engine.setSpeaker(speaker)
    engine.setMode('api', apiKey)
    engine.setDirectFetch(false)
    await engine.extractParagraphsAsync()

    const action = autoReadAction
    const descriptor = buildPanelDescriptor(engine, startP, endP, 'api', speed, speaker, action, action === 'stop' ? t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成') : undefined)
    const cacheKey = buildPreparedTtsCacheKey(descriptor)
    const continuationGeneration = ++playbackContinuationGeneration
    setPlaybackRange(descriptor.start, descriptor.end)
    if (await engineHasPrepared(engine as PreparedHttpTTSEngine, cacheKey)) {
      if (continuationGeneration !== playbackContinuationGeneration) return
      installPlaybackCallbacks(engine, continuationGeneration, () => (engine as PreparedHttpTTSEngine).speakPrepared(cacheKey))
      createBar(engine)
      if (await (engine as PreparedHttpTTSEngine).speakPrepared(cacheKey)) {
        return
      }
      if (continuationGeneration !== playbackContinuationGeneration) return
      removeBar()
    }
    if (continuationGeneration !== playbackContinuationGeneration) return
    installPlaybackCallbacks(engine, continuationGeneration, () => { engine.speak(descriptor.start, descriptor.end) })
    createBar(engine)
    engine.speak(descriptor.start, descriptor.end)
  })
  appendPrepareButton(container, autoSel, () => ({ start: range.start.getValue(), end: range.end.getValue() }), () => {
    const apiKey = keyInput.value.trim()
    if (!apiKey) {
      Notify.showErrorCommandCannotExecute(t('tts.enterApiKey', undefined, '请填写 API Key'))
      return null
    }
    const speed = parseFloat(rateSlider.value)
    const speaker = speakerSel.value
    saveSFAPIConfig({ apiKey })
    saveTTSSettings({ apiSpeed: speed, speaker, lastMode: 'api' })
    const engine = getHttpTTSEngine()
    engine.setSpeed(speed)
    engine.setSpeaker(speaker)
    engine.setMode('api', apiKey)
    engine.setDirectFetch(false)
    return engine as PreparedTTSEngine
  }, (engine, startP, endP, action) => buildPanelDescriptor(
    engine, startP, endP, 'api', parseFloat(rateSlider.value), speakerSel.value, action,
    action === 'stop' ? t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成') : undefined,
  ), (engine, continuationGeneration, restart) => {
    installPlaybackCallbacks(engine as HttpTTSEngine, continuationGeneration, restart)
  })
  container.appendChild(btns.wrap)
}

/** 切换朗读引擎时停掉另一条通路，避免两个引擎同时出声 */
function stopInactiveTTSEngines(keep: 'edge' | 'http'): void {
  if (keep !== 'edge') getEdgeTTSEngine().stop()
  if (keep !== 'http') getHttpTTSEngine().stop()
}

/** 启动 Edge 在线朗读（手机端经内核代理，逻辑与硅基流动一致） */
function startEdgePlayback(voice: string, rate: number, startP: number, endP: number | undefined): void {
  stopInactiveTTSEngines('edge')
  const engine = getEdgeTTSEngine()
  engine.setVoice(voice)
  engine.setRate(rate)
  const continuationGeneration = ++playbackContinuationGeneration
  void (async () => {
    await engine.extractParagraphsAsync()
    if (continuationGeneration !== playbackContinuationGeneration) return
    installEdgePlaybackCallbacks(engine, continuationGeneration, () => { engine.speak(startP, endP) })
    createBar(engine)
    setPlaybackRange(startP, endP)
    engine.speak(startP, endP)
  })()
}

/** Edge 引擎的播放条回调（自动继续下一篇、朗读完成提示） */
function installEdgePlaybackCallbacks(
  engine: ReturnType<typeof getEdgeTTSEngine>,
  continuationGeneration = ++playbackContinuationGeneration,
  restart?: () => void,
): void {
  engine.onStateChange = (st, idx, tot) => updateBar(st, idx, tot)
  engine.onError = (msg) => { Notify.showErrorCommandCannotExecute(msg); removeBar() }
  engine.onFinish = async () => {
    if (autoReadAction === 'stop') {
      const status = bar?.querySelector('#tm-s') as HTMLElement
      if (status) status.textContent = t('tts.readingComplete', undefined, '朗读完成')
      engine.onStateChange = () => {}
      await engine.speakOnce(t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成'), () => removeBar())
      return
    }
    if (autoReadAction === 'repeat') {
      // 重复：重新读同一范围
      if (continuationGeneration === playbackContinuationGeneration) restart?.()
      return
    }
    const success = await navigateToAdjacentDoc(autoReadAction)
    if (continuationGeneration !== playbackContinuationGeneration) return
    if (!success) { removeBar(); showMessage(t('tts.noMoreDocuments', undefined, '已无更多文档'), 2000, 'info'); return }
    await waitForDocLoaded()
    if (continuationGeneration !== playbackContinuationGeneration) return
    await engine.extractParagraphsAsync()
    if (continuationGeneration !== playbackContinuationGeneration) return
    resetPlaybackRange()
    engine.speak(0, undefined)
  }
}

function installPlaybackCallbacks(
  engine: HttpTTSEngine,
  continuationGeneration = ++playbackContinuationGeneration,
  restart?: () => Promise<boolean> | boolean | void,
): void {
  engine.onStateChange = (st, idx, tot) => updateBar(st, idx, tot)
  engine.onError = (msg) => { Notify.showErrorCommandCannotExecute(msg); removeBar() }
  engine.onFinish = async (prepared) => {
    if (autoReadAction === 'stop') {
      const status = bar?.querySelector('#tm-s') as HTMLElement
      if (status) status.textContent = t('tts.readingComplete', undefined, '朗读完成')
      engine.onStateChange = () => {}
      if (prepared) {
        removeBar()
        return
      }
      await engine.speakOnce(t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成'), () => removeBar())
      return
    }
    if (autoReadAction === 'repeat') {
      // 重复：优先重放准备好的音频；没有则重读同一范围
      if (continuationGeneration !== playbackContinuationGeneration) return
      if (restart) { await restart() }
      else { await engine.extractParagraphsAsync(); engine.speak(0, undefined) }
      return
    }
    const success = await navigateToAdjacentDoc(autoReadAction)
    if (continuationGeneration !== playbackContinuationGeneration) return
    if (!success) { removeBar(); showMessage(t('tts.noMoreDocuments', undefined, '已无更多文档'), 2000, 'info'); return }
    await waitForDocLoaded()
    if (continuationGeneration !== playbackContinuationGeneration) return
    await engine.extractParagraphsAsync()
    if (continuationGeneration !== playbackContinuationGeneration) return
    resetPlaybackRange()
    engine.speak(0, undefined)
  }
}

function appendPrepareButton(
  container: HTMLElement,
  autoSel: AppleSelectEl | undefined,
  getRange: () => { start: number; end: number },
  configureEngine: () => PreparedTTSEngine | null,
  buildDescriptor: (engine: PreparedTTSEngine, start: number, end: number, action: AutoReadAction) => PreparedCacheDescriptor,
  installCallbacks: (engine: PreparedTTSEngine, continuationGeneration: number, restart: () => Promise<boolean> | boolean | void) => void,
): void {
  const prepareRow = document.createElement('div')
  prepareRow.style.cssText = 'display:flex;align-items:center;gap:10px;margin-top:10px'
  const refresh = makeBtn(t('tts.refresh', undefined, '刷新'), { flex: 1, secondary: true })
  refresh.style.display = 'none'
  const prepareButton = makeBtn(t('tts.prepareAndRead', undefined, '手机息屏或后台朗读准备'), { flex: 2, secondary: true })
  prepareButton.style.minWidth = '0'
  prepareButton.style.boxSizing = 'border-box'
  prepareButton.style.whiteSpace = 'normal'

  const setPreparedButtonStyle = (prepared: boolean) => {
    prepareButton.style.background = prepared ? 'var(--b3-theme-success)' : 'var(--b3-theme-primary-lightest, color-mix(in srgb, var(--b3-theme-primary) 12%, transparent))'
    prepareButton.style.color = prepared ? 'var(--b3-theme-on-primary, #fff)' : 'var(--b3-theme-primary)'
    prepareButton.style.border = prepared ? '1px solid var(--b3-theme-success)' : '1px solid var(--b3-theme-primary-light, color-mix(in srgb, var(--b3-theme-primary) 35%, transparent))'
  }
  setPreparedButtonStyle(false)
  prepareRow.appendChild(refresh)
  prepareRow.appendChild(prepareButton)

  let preparing = false
  let preparedEngine: PreparedHttpTTSEngine | null = null
  let preparedKey = ''
  let restoreGeneration = 0
  const taskGeneration = ++mobilePanelGeneration
  const card = container.parentElement
  const modeBar = card?.querySelector('[data-tts-mode-bar="true"]') as HTMLElement | null
  const controls = Array.from(card?.querySelectorAll('input, select, a, [data-apple-select], [data-tts-range-picker]') || []) as HTMLElement[]
  const setLocked = (locked: boolean) => {
    preparing = locked
    if (modeBar) { modeBar.dataset.locked = locked ? 'true' : 'false'; modeBar.style.pointerEvents = locked ? 'none' : ''; modeBar.style.opacity = locked ? '0.55' : '' }
    if (overlay) overlay.dataset.locked = locked ? 'true' : 'false'
    for (const control of controls) { if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) control.disabled = locked; else control.style.pointerEvents = locked ? 'none' : '' }
    prepareButton.style.opacity = locked ? '0.65' : '1'
  }
  const currentDescriptor = (engine: PreparedTTSEngine): PreparedCacheDescriptor => {
    const { start, end } = getRange()
    const action = (autoSel?.value || 'stop') as AutoReadAction
    return buildDescriptor(engine, start, end, action)
  }
  const showIdle = () => {
    preparedEngine = null
    preparedKey = ''
    prepareButton.textContent = t('tts.prepareAndRead', undefined, '手机息屏或后台朗读准备')
    setPreparedButtonStyle(false)
    refresh.style.display = 'none'
  }
  const showReady = (engine: PreparedTTSEngine, key: string) => {
    preparedEngine = engine
    preparedKey = key
    prepareButton.textContent = t('tts.cachedClickToRead', undefined, '已缓存，请点击开始朗读')
    setPreparedButtonStyle(true)
    refresh.style.display = 'block'
  }
  const prepareCurrent = async (force: boolean) => {
    if (preparing) return
    const engine = configureEngine()
    if (!engine) return
    autoReadAction = (autoSel?.value || 'stop') as 'stop' | 'next' | 'prev' | 'repeat'
    saveTTSSettings({ autoReadAction })
    let startP = getRange().start
    let endP: number | undefined = getRange().end
    const completionSpeech = autoReadAction === 'stop' ? t('tts.documentReadingCompleteSpeech', undefined, '本文档已经朗读完成') : undefined
    setLocked(true)
    prepareButton.textContent = t('tts.preparingAudio', { current: 0, total: endP - startP + 1 + (completionSpeech ? 1 : 0) }, '正在准备音频')
    try {
      await engine.extractParagraphsAsync()
      const descriptor = currentDescriptor(engine)
      rememberTtsRange(getCurrentDocId(), engine.getParagraphs(), descriptor.start, descriptor.end)
      const key = buildPreparedTtsCacheKey(descriptor)
      startP = descriptor.start
      endP = descriptor.end
      if (force) {
        engine.clearPreparedAudio()
        await engine.clearPreparedCache(key)
      }
      const cached = await engineHasPrepared(engine, key)
      const shouldPrepare = force || !cached
      if (shouldPrepare) {
        await engine.prepareAudio(startP, endP, ({ current, total: progressTotal }) => {
          if (taskGeneration === mobilePanelGeneration) prepareButton.textContent = t('tts.preparingAudio', { current, total: progressTotal }, `正在准备 ${current} / ${progressTotal}`)
        }, completionSpeech, descriptor)
      }
      if (taskGeneration !== mobilePanelGeneration || !overlay) return
      if (!(await engineHasPrepared(engine, key))) throw new Error('准备完成后未生成可播放音频')
      showReady(engine, key)
      if (shouldPrepare) Notify.showSuccess(t('tts.preparedBackgroundReady', undefined, '准备完成，可以息屏或挂后台朗读'))
    } catch (error) {
      if (taskGeneration !== mobilePanelGeneration) return
      showIdle()
      const message = error instanceof Error ? error.message : String(error)
      const key = force ? 'tts.reprepareFailed' : 'tts.prepareFailed'
      const fallback = force ? `重新准备失败：${message}` : `准备失败：${message}`
      Notify.showErrorCommandCannotExecute(t(key, { error: message }, fallback))
    } finally {
      if (taskGeneration === mobilePanelGeneration) setLocked(false)
    }
  }
  bindTap(refresh, () => { void prepareCurrent(true) })
  container.appendChild(prepareRow)

  const restore = async () => {
    const generation = ++restoreGeneration
    const engine = configureEngine()
    if (!engine) return
    await engine.extractParagraphsAsync()
    if (generation !== restoreGeneration || taskGeneration !== mobilePanelGeneration || !overlay) return
    const descriptor = currentDescriptor(engine)
    const key = buildPreparedTtsCacheKey(descriptor)
    const hasPrepared = await engineHasPrepared(engine, key)
    logger.log('[TTS] 准备状态判定:', {
      docId: descriptor.docId,
      range: `${descriptor.start}-${descriptor.end}`,
      mode: descriptor.mode,
      hit: hasPrepared,
    })
    if (hasPrepared && generation === restoreGeneration && taskGeneration === mobilePanelGeneration && overlay) showReady(engine, key)
    else if (generation === restoreGeneration && taskGeneration === mobilePanelGeneration) showIdle()
  }
  for (const control of controls) {
    if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
      control.addEventListener('change', () => { showIdle(); void restore() })
      if (control instanceof HTMLInputElement) control.addEventListener('input', () => { showIdle(); void restore() })
    } else if (control.dataset.ttsRangePicker === 'true') {
      control.addEventListener('tts-range-change', () => { showIdle(); void restore() })
    }
  }
  void restore()

  // 切换文档后必须重新判定准备状态：缓存键包含文档 ID 与全文哈希，
  // 旧文档的「已缓存」不应延续到新文档。手机端 switch-protyle 可能延迟或不触发，
  // 因此两个事件都监听；点击准备按钮时还会再核对一次（见下方 bindTap）。
  // 切换免费/API 模式会重新渲染本组件，这里先退订，避免监听器累积。
  if (docChangeUnsub) { docChangeUnsub(); docChangeUnsub = null }
  const handleDocChanged = () => { void restore() }
  const panelEventBus = (pluginInstance as any)?.eventBus ?? (pluginInstance as any)?.app?.eventBus
  panelEventBus?.on('switch-protyle', handleDocChanged)
  panelEventBus?.on('loaded-protyle-dynamic', handleDocChanged)
  docChangeUnsub = () => {
    panelEventBus?.off('switch-protyle', handleDocChanged)
    panelEventBus?.off('loaded-protyle-dynamic', handleDocChanged)
  }

  bindTap(prepareButton, async () => {
    if (preparing) return
    if (preparedEngine && preparedKey) {
      // 关键：preparedKey 可能是切换文档前算出来的，直接用会播放上一篇的音频。
      // 因此播放前按当前文档/范围/参数重新计算一次键，不一致则重新判定与准备。
      await preparedEngine.extractParagraphsAsync()
      const preparedDescriptor = currentDescriptor(preparedEngine)
      const currentKey = buildPreparedTtsCacheKey(preparedDescriptor)
      if (currentKey !== preparedKey) {
        logger.log('[TTS] 准备状态已失效（文档或参数已变化），重新准备')
        showIdle()
        await prepareCurrent(false)
        return
      }
      if (await engineHasPrepared(preparedEngine, preparedKey)) {
        logger.log('[MobileTTS] 播放已准备音频:', {
          key: preparedKey.slice(0, 8),
          start: preparedDescriptor.start,
          end: preparedDescriptor.end,
          mode: preparedDescriptor.mode,
        })
        const continuationGeneration = ++playbackContinuationGeneration
        installCallbacks(preparedEngine, continuationGeneration, () => preparedEngine!.speakPrepared(preparedKey))
        createBar(preparedEngine)
        setPlaybackRange(preparedDescriptor.start, preparedDescriptor.end)
        if (await preparedEngine.speakPrepared(preparedKey)) {
          removeOverlay()
          return
        }
        // 连续音频播放失败时退回逐段合成，避免「点了没反应」
        if (continuationGeneration !== playbackContinuationGeneration) return
        logger.warn('[TTS] 准备音频播放失败，回退逐段合成')
        removeBar()
        installCallbacks(preparedEngine, continuationGeneration, () => preparedEngine!.speakPrepared(preparedKey))
        createBar(preparedEngine)
        preparedEngine.speak(preparedDescriptor.start, preparedDescriptor.end)
        removeOverlay()
        return
      }
    }
    await prepareCurrent(false)
  })
}

// ─── 工具函数 ──

/** 等待新文档加载完成（监听 loaded-protyle-dynamic，5s 超时兜底） */
function waitForDocLoaded(): Promise<void> {
  // 事件只派发到插件实例自己的 eventBus（思源 App 上没有 eventBus）
  const eventBus = (pluginInstance as any)?.eventBus ?? (pluginInstance as any)?.app?.eventBus
  return new Promise((resolve) => {
    const handler = () => {
      eventBus?.off?.('loaded-protyle-dynamic', handler)
      resolve()
    }
    eventBus?.on?.('loaded-protyle-dynamic', handler)
    setTimeout(() => {
      eventBus?.off?.('loaded-protyle-dynamic', handler)
      resolve()
    }, 5000)
  })
}

// ─── 播放条（Apple 胶囊形）──

function createBar(engine: TTSController): void {
  removeBar()
  const b = document.createElement('div')
  b.style.cssText = `
    position:fixed;bottom:80px;left:16px;right:16px;z-index:6;
    border-radius:9999px;padding:10px 14px;
    display:flex;align-items:center;gap:2px;
    font-size:13px;user-select:none;
    box-shadow:0 8px 32px rgba(0,0,0,0.12),
               0 0 0 0.5px rgba(0,0,0,0.06),
               inset 0 1px 0 rgba(255,255,255,0.12);
    backdrop-filter:blur(40px) saturate(180%);
    -webkit-backdrop-filter:blur(40px) saturate(180%);
  `
  applyFloatPanelBackground(b, undefined, 0.82)
  barThemeUnsub = observeSiYuanThemeMode(() => applyFloatPanelBackground(b, undefined, 0.82))
  b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: false })

  const status = el('span', t('tts.reading', undefined, '朗读中'))
  status.id = 'tm-s'
  status.style.cssText = 'font-weight:600;font-size:13px;white-space:nowrap;letter-spacing:-0.02em;'
  b.appendChild(status)

  const prog = el('span', '0 / 0')
  prog.id = 'tm-p'
  prog.style.cssText = 'opacity:0.45;font-size:12px;white-space:nowrap;margin-left:6px;font-variant-numeric:tabular-nums;'
  b.appendChild(prog)

  // 重复朗读当前块：显示剩余次数（1→2→3 循环，每读完一遍自动减 1）
  // 左右各一个等宽弹性占位 → 按钮相对「左侧状态文字」与「右侧控制按钮」居中
  const spacerLeft = el('span', '')
  spacerLeft.style.flex = '1'
  b.appendChild(spacerLeft)

  const repeatBtn = createRepeatButton(true)
  repeatBtn.id = 'tm-rp'
  bindTap(repeatBtn, () => {
    const current = barEngine?.repeatRemaining ?? 1
    barEngine?.setRepeatCount(current >= TTS_REPEAT_MAX ? 1 : current + 1)
    syncRepeatButton(bar, barEngine)
  })
  b.appendChild(repeatBtn)

  const spacerRight = el('span', '')
  spacerRight.style.flex = '1'
  b.appendChild(spacerRight)

  // 控制按钮（SVG 图标）
  b.appendChild(createIconButton('skip-back', t('tts.previousParagraph', undefined, '上一段'), 18, () => engine.prevParagraph(), { isMobile: true }))

  const pp = createIconButton('pause', t('tts.pause', undefined, '暂停'), 20, () => {
    if (engine.isPlaying) engine.pause()
    else if (engine.isPaused) engine.resume()
  }, { isMobile: true, isPrimary: true })
  pp.id = 'tm-pp'
  b.appendChild(pp)

  b.appendChild(createIconButton('skip-forward', t('tts.nextParagraph', undefined, '下一段'), 18, () => engine.nextParagraph(), { isMobile: true }))

  // 分隔线
  const sep = document.createElement('div')
  sep.style.cssText = 'width:1px;height:24px;background:var(--b3-theme-on-surface);opacity:0.1;margin:0 4px;'
    b.appendChild(sep)

  b.appendChild(createIconButton('square', t('tts.stop', undefined, '停止'), 18, () => { playbackContinuationGeneration++; engine.stop(); removeBar() }, { isMobile: true }))


  document.body.appendChild(b)
  bar = b
  barEngine = engine
  syncRepeatButton(bar, barEngine)
}

function updateBar(st: string, idx: number, tot: number): void {
  if (!bar) return
  const s = bar.querySelector('#tm-s') as HTMLElement
  const p = bar.querySelector('#tm-p') as HTMLElement
  const pp = bar.querySelector('#tm-pp') as HTMLElement
  const m: Record<string, string> = { loading: t('tts.synthesizing', undefined, '合成中'), playing: t('tts.reading', undefined, '朗读中'), paused: t('tts.paused', undefined, '已暂停'), idle: t('tts.stop', undefined, '停止') }
  if (s) s.textContent = m[st] || t('tts.reading', undefined, '朗读中')
  if (p && tot > 0) p.textContent = formatRangeProgress(idx, tot)
  if (pp) {
    const isPlaying = st === 'playing' || st === 'loading'
    updateButtonIcon(pp, isPlaying ? 'pause' : 'play', 18, true)
  }
  // 重复次数随「读完一遍自动减」实时刷新
  syncRepeatButton(bar, barEngine)
}

// ─── UI 工具 ──

function bindTap(el: HTMLElement, fn: () => void): void {
  let touchActive = false
  let suppressClickUntil = 0

  el.addEventListener('touchstart', (e) => {
    touchActive = true
    e.preventDefault()
  }, { passive: false })
  el.addEventListener('touchend', (e) => {
    if (!touchActive) return
    touchActive = false
    suppressClickUntil = Date.now() + 700
    e.preventDefault()
    fn()
  }, { passive: false })
  el.addEventListener('touchcancel', () => {
    touchActive = false
  })
  el.addEventListener('click', (e) => {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault()
      return
    }
    fn()
  })
}

function el(tag: string, text: string) { const e = document.createElement(tag); e.textContent = text; return e }

function makeRow(label: string): HTMLElement {
  const row = document.createElement('div')
  row.style.cssText = 'margin-bottom:14px'
  const lbl = document.createElement('div')
  lbl.textContent = label
  lbl.style.cssText = 'font-size:13px;margin-bottom:6px;opacity:0.6;font-weight:500;letter-spacing:-0.01em;'
  row.appendChild(lbl)
  return row
}

function makeSelect(items: Array<{ v: string; t: string }>): AppleSelectEl {
  const sel = createAppleSelectEl({
    fontSize: '15px',
    padding: '10px 14px',
    width: '100%',
    rowPadding: '10px 14px',
  })
  for (const i of items) { const o = document.createElement('option'); o.value = i.v; o.textContent = i.t; sel.appendChild(o) }
  return sel
}

/** Apple 风格按钮行（胶囊形取消 + 确认） */
function makeBtnRow(): { wrap: HTMLElement; cancel: HTMLElement; confirm: HTMLElement } {
  const wrap = document.createElement('div')
  wrap.style.cssText = 'display:flex;gap:10px;margin-top:4px'
  const cancel = makeBtn(t('tts.cancel', undefined, '取消'), { flex: 1, secondary: true })
  const confirm = makeBtn(t('tts.startReading', undefined, '开始朗读'), { flex: 2, primary: true })
  wrap.appendChild(cancel); wrap.appendChild(confirm)
  return { wrap, cancel, confirm }
}

function makeBtn(text: string, o: { flex?: number; primary?: boolean; secondary?: boolean }): HTMLElement {
  const b = document.createElement('div')
  b.textContent = text
  const bg = o.primary
    ? 'var(--b3-theme-primary)'
    : 'color-mix(in srgb, var(--b3-theme-on-surface) 8%, transparent)'
  const fg = o.primary ? 'var(--b3-theme-on-primary)' : 'var(--b3-theme-on-background)'
  const shadow = o.primary
    ? 'box-shadow:0 2px 8px color-mix(in srgb, var(--b3-theme-primary) 30%, transparent);'
    : ''
  b.style.cssText = `
    flex:${o.flex || 1};padding:13px 0;border-radius:9999px;text-align:center;
    border:none;background:${bg};color:${fg};
    font-size:15px;font-weight:500;letter-spacing:-0.02em;
    cursor:pointer;${shadow}
    transition:transform 0.15s cubic-bezier(0.4,0,0.2,1),opacity 0.15s;
  `
  b.addEventListener('touchstart', () => {
    b.style.transform = 'scale(0.97)'
    b.style.opacity = '0.8'
  }, { passive: true })
  b.addEventListener('touchend', () => {
    b.style.transform = 'scale(1)'
    b.style.opacity = '1'
  }, { passive: true })
  return b
}

function removeOverlay(): void {
  mobilePanelGeneration++
  const activeElement = document.activeElement
  if (
    activeElement instanceof HTMLElement
    && (activeElement.matches('input, textarea') || activeElement.isContentEditable)
  ) {
    activeElement.blur()
  }

  if (panelThemeUnsub) { panelThemeUnsub(); panelThemeUnsub = null }
  if (docChangeUnsub) { docChangeUnsub(); docChangeUnsub = null }
  if (overlay) { overlay.remove(); overlay = null }
}
function removeBar(): void {
  if (barThemeUnsub) { barThemeUnsub(); barThemeUnsub = null }
  if (bar) { bar.remove(); bar = null }
  barEngine = null
}
