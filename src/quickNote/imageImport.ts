/**
 * ⑧ 图片快捷导入 — 弹窗输入 + 模板合成 + 单图写入日记底部
 *
 * 供两处复用：
 * - 工具栏按钮（无思源块光标时）：独立输入弹窗 → 选图 → 合成 → 追加日记底部
 * - 一键记事弹窗内点击图片按钮：直接读取弹窗输入内容 → 选图 → 合成 → 追加日记底部
 */
import { fetchSyncPost } from 'siyuan'
import { logger } from '@/utils/logger'
import { t } from '../i18n/runtime'
import { uploadImageFile } from './imageInsert'
import { processTemplateVariables } from './templateVariables'

/** 默认模板：内容作为任务列表项，图片两空格缩进续行（软换行） */
export const DEFAULT_IMAGE_PROMPT_TEMPLATE = '- [ ] {{content}}\n  {{image}}'

/** 旧版默认模板：升级后自动按新默认模板处理，避免已开启过开关的配置继续沿用旧样式 */
export const LEGACY_IMAGE_PROMPT_TEMPLATES = ['- 【】 {{content}}\n  {{image}}']

/** 解析图片记事模板：空值或旧默认模板回退到新默认模板 */
export function resolveImagePromptTemplate(template: string | undefined | null): string {
  const normalized = (template ?? '').replace(/\r\n/g, '\n')
  if (!normalized.trim()) return DEFAULT_IMAGE_PROMPT_TEMPLATE
  if (LEGACY_IMAGE_PROMPT_TEMPLATES.includes(normalized.trim())) return DEFAULT_IMAGE_PROMPT_TEMPLATE
  return template as string
}

export interface ImagePromptConfig {
  imageUploadNotebookId?: string
  imageUploadTemplate?: string
  showNotification?: boolean
}

export type ImagePromptResult =
  | { status: 'saved' }
  | { status: 'canceled' }
  | { status: 'error', message: string }

/**
 * 渲染图片记事模板。
 * - {{content}}：弹窗输入内容
 * - {{image}}：图片 Markdown `![](assets/xxx.png)`
 * - {{imagePath}}：图片资源路径
 * - 兼容 processTemplateVariables 的日期时间等变量
 * - 先替换占位符为哨兵再处理日期变量，避免用户输入里的 {{date}} 被误替换
 * - 模板缺少 {{content}} / {{image}} 时自动补齐，避免内容或图片丢失
 */
export function renderImagePromptTemplate(
  template: string | undefined | null,
  content: string,
  assetPath: string,
): string {
  const raw = resolveImagePromptTemplate(template)
  const text = (content ?? '').trim()
  const imageMd = assetPath ? `![](${assetPath})` : ''

  const hasContentPlaceholder = /\{\{content\}\}/.test(raw)
  const hasImagePlaceholder = /\{\{(?:image|imagePath)\}\}/.test(raw)

  const CONTENT_TOKEN = '__QN_IMAGE_CONTENT_TOKEN_7f3a__'
  const IMAGE_TOKEN = '__QN_IMAGE_MD_TOKEN_7f3a__'
  const PATH_TOKEN = '__QN_IMAGE_PATH_TOKEN_7f3a__'

  let result = raw
    .replace(/\{\{content\}\}/g, CONTENT_TOKEN)
    .replace(/\{\{imagePath\}\}/g, PATH_TOKEN)
    .replace(/\{\{image\}\}/g, IMAGE_TOKEN)

  result = processTemplateVariables(result)

  result = result
    .replace(/__QN_IMAGE_CONTENT_TOKEN_7f3a__/g, () => text)
    .replace(/__QN_IMAGE_PATH_TOKEN_7f3a__/g, () => assetPath)
    .replace(/__QN_IMAGE_MD_TOKEN_7f3a__/g, () => imageMd)

  // 兜底：模板漏写占位符时不丢内容 / 不丢图片
  if (!hasContentPlaceholder && text) {
    const trimmed = result.replace(/\s+$/, '')
    result = trimmed ? `${text}\n${trimmed}` : text
  }
  if (!hasImagePlaceholder && imageMd) {
    const trimmed = result.replace(/\s+$/, '')
    result = trimmed ? `${trimmed}\n${imageMd}` : imageMd
  }

  return result.replace(/\s+$/, '')
}

/** 追加 Markdown 到日记底部 */
export async function appendMarkdownToDailyNote(
  notebookId: string,
  markdown: string,
): Promise<{ ok: boolean, msg?: string }> {
  const data = markdown.endsWith('\n') ? markdown : `${markdown}\n`
  try {
    const response: any = await fetchSyncPost('/api/block/appendDailyNoteBlock', {
      data,
      dataType: 'markdown',
      notebook: notebookId,
    })
    if (response?.code === 0) return { ok: true }
    return {
      ok: false,
      msg: response?.msg || '',
    }
  } catch (error: any) {
    return {
      ok: false,
      msg: error?.message || String(error),
    }
  }
}

/** 重入锁：防止快速双击图片按钮打开多个文件选择器 */
let isPickingSingleImage = false

/**
 * 打开系统文件选择器并选择单张图片（不允许多选）。
 * 取消选择 / 超时 / 已有选择器打开时返回 null。
 */
export function pickSingleImageFile(): Promise<File | null> {
  if (isPickingSingleImage) return Promise.resolve(null)
  isPickingSingleImage = true
  return new Promise<File | null>((resolve) => {
    // 防止切后台时误触发一键记事弹窗（与 imageInsert 保持一致）
    ;(window as any).__imagePickerActive = true

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/*'
    fileInput.multiple = false
    fileInput.style.display = 'none'
    document.body.appendChild(fileInput)

    let settled = false

    function onWindowFocus(): void {
      window.removeEventListener('focus', onWindowFocus)
      setTimeout(() => {
        if (!settled && (!fileInput.files || fileInput.files.length === 0)) {
          finish(null)
        }
      }, 300)
    }

    function cleanup(): void {
      // 延迟清除标记，覆盖 visibilitychange 触发窗口
      setTimeout(() => {
        (window as any).__imagePickerActive = false
      }, 500)
      try {
        document.body.removeChild(fileInput)
      } catch {
        /* ignore */
      }
      window.removeEventListener('focus', onWindowFocus)
    }

    function finish(file: File | null): void {
      if (settled) return
      settled = true
      isPickingSingleImage = false
      cleanup()
      resolve(file)
    }

    fileInput.onchange = () => finish(fileInput.files?.[0] ?? null)
    fileInput.addEventListener('cancel', () => finish(null), { once: true })
    window.addEventListener('focus', onWindowFocus)

    // 安全兜底：避免极端情况下 Promise 永挂
    setTimeout(() => finish(null), 120000)

    fileInput.click()
  })
}

/**
 * 已拿到图片文件时执行：上传 → 渲染模板 → 写入日记底部。
 * 拆出来是为了让一键记事弹窗能在用户手势内先同步打开选图器，再读取弹窗内容。
 */
export async function runImagePromptImportWithFile(
  config: ImagePromptConfig,
  content: string,
  file: File,
): Promise<ImagePromptResult> {
  const notebookId = (config.imageUploadNotebookId || '').trim()
  if (!notebookId) {
    return {
      status: 'error',
      message: t('imagePrompt.configureNotebook', undefined, '请先配置日记笔记本ID'),
    }
  }

  try {
    // 注意：/api/asset/upload 的 id 参数必须是文档 ID，传笔记本 ID 会报
    // "插入资源文件失败，请重新打开文档"。这里与原⑧按钮一致，不传 id 上传到默认资源目录。
    const assetPath = await uploadImageFile(file)
    const markdown = renderImagePromptTemplate(config.imageUploadTemplate, content, assetPath)
    const result = await appendMarkdownToDailyNote(notebookId, markdown)
    if (!result.ok) {
      logger.warn('[图片记事] 写入日记失败:', result.msg)
      return {
        status: 'error',
        message: result.msg || '',
      }
    }
    return { status: 'saved' }
  } catch (error: any) {
    logger.warn('[图片记事] 执行失败:', error)
    return {
      status: 'error',
      message: error?.message || '',
    }
  }
}

/**
 * 完整执行一次「内容 + 第一张图片 → 模板 → 日记底部」。
 * 不处理 UI（由调用方决定弹窗去留）；通知按 config.showNotification。
 */
export async function runImagePromptImport(
  config: ImagePromptConfig,
  content: string,
): Promise<ImagePromptResult> {
  const notebookId = (config.imageUploadNotebookId || '').trim()
  if (!notebookId) {
    return {
      status: 'error',
      message: t('imagePrompt.configureNotebook', undefined, '请先配置日记笔记本ID'),
    }
  }

  // 注意：pickSingleImageFile 内部会同步触发 fileInput.click()，
  // 调用方不要在它之前 await，否则移动端 WebView 会因丢失用户手势而打不开选图器。
  const file = await pickSingleImageFile()
  if (!file) return { status: 'canceled' }

  return runImagePromptImportWithFile(config, content, file)
}
