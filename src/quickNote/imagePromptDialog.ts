import type { ImagePromptConfig } from './imageImport'
/**
 * ⑧ 图片快捷导入 — 无光标时的输入弹窗
 *
 * 流程：输入内容 → 确认 → 选第一张图片 → 按模板合成 → 写入日记底部。
 * 复用一键记事的明暗主题与手机/桌面布局习惯。
 */
import { getFrontend } from 'siyuan'
import { t } from '../i18n/runtime'
import * as Notify from '../notification'
import {

  runImagePromptImport,
} from './imageImport'

function isSiyuanDarkMode(): boolean {
  const style = getComputedStyle(document.documentElement)
  const bg = style.getPropertyValue('--b3-theme-background').trim()
  if (bg.startsWith('#')) {
    const r = Number.parseInt(bg.slice(1, 3), 16)
    const g = Number.parseInt(bg.slice(3, 5), 16)
    const b = Number.parseInt(bg.slice(5, 7), 16)
    return (r * 299 + g * 587 + b * 114) / 1000 < 128
  }
  if (bg.startsWith('rgb')) {
    const match = bg.match(/(\d+)/g)
    if (match && match.length >= 3) {
      return (Number.parseInt(match[0]) * 299 + Number.parseInt(match[1]) * 587 + Number.parseInt(match[2]) * 114) / 1000 < 128
    }
  }
  return !!window.matchMedia?.('(prefers-color-scheme: dark)').matches
}

function isMobileEnv(): boolean {
  const frontend = getFrontend()
  return frontend === 'mobile' || frontend === 'browser-mobile'
}

export function showImagePromptDialog(config: ImagePromptConfig): void {
  // 已存在则先移除，避免重复打开
  document.getElementById('tc-image-prompt-dialog')?.remove()

  const isDark = isSiyuanDarkMode()
  const isMobile = isMobileEnv()

  const overlay = document.createElement('div')
  overlay.id = 'tc-image-prompt-dialog'
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    background: rgba(0, 0, 0, ${isDark ? '0.55' : '0.38'});
    display: flex;
    align-items: ${isMobile ? 'flex-start' : 'center'};
    justify-content: center;
    padding: ${isMobile ? '56px 0 0' : '0'};
    box-sizing: border-box;
  `

  const card = document.createElement('div')
  card.style.cssText = `
    width: min(420px, 92vw);
    background: ${isDark ? '#1e1e1e' : '#ffffff'};
    color: ${isDark ? '#e0e0e0' : '#1c1c1e'};
    border-radius: 14px;
    padding: 16px 18px 14px;
    box-shadow: ${isDark ? '0 16px 48px rgba(0, 0, 0, 0.55)' : '0 16px 48px rgba(0, 0, 0, 0.18)'};
    border: 1px solid ${isDark ? '#404040' : 'rgba(0, 0, 0, 0.08)'};
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-sizing: border-box;
  `

  const title = document.createElement('h2')
  title.textContent = t('imagePrompt.dialogTitle', undefined, '🖼️ 图片记事')
  title.style.cssText = `
    margin: 0;
    font-size: 17px;
    font-weight: 600;
    text-align: center;
    color: ${isDark ? '#e0e0e0' : '#1c1c1e'};
  `

  const textarea = document.createElement('textarea')
  textarea.placeholder = t('imagePrompt.placeholder', undefined, '请输入内容，确认后选择图片...')
  textarea.style.cssText = `
    width: 100%;
    min-height: ${isMobile ? '120px' : '150px'};
    max-height: 50vh;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid ${isDark ? '#404040' : '#e0e0e0'};
    background: ${isDark ? '#2a2a2a' : '#ffffff'};
    color: ${isDark ? '#e0e0e0' : '#333'};
    font-size: 15px;
    line-height: 1.5;
    font-family: inherit;
    resize: vertical;
    box-sizing: border-box;
    outline: none;
  `

  const errorEl = document.createElement('div')
  errorEl.style.cssText = `
    min-height: 18px;
    font-size: 12px;
    line-height: 18px;
    color: #ef4444;
    text-align: left;
  `

  const buttonRow = document.createElement('div')
  buttonRow.style.cssText = `
    display: flex;
    gap: 10px;
    justify-content: ${isMobile ? 'stretch' : 'flex-end'};
  `

  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.textContent = t('imagePrompt.cancel', undefined, '取消')
  cancelBtn.style.cssText = `
    flex: ${isMobile ? '1' : '0 0 auto'};
    min-width: 84px;
    padding: 8px 18px;
    font-size: 14px;
    border-radius: 8px;
    border: 1px solid ${isDark ? '#555' : '#d0d0d0'};
    background: ${isDark ? '#333' : '#f2f2f7'};
    color: ${isDark ? '#e0e0e0' : '#333'};
    cursor: pointer;
  `

  const confirmBtn = document.createElement('button')
  confirmBtn.type = 'button'
  confirmBtn.textContent = t('imagePrompt.confirm', undefined, '确认')
  confirmBtn.style.cssText = `
    flex: ${isMobile ? '1' : '0 0 auto'};
    min-width: 84px;
    padding: 8px 18px;
    font-size: 14px;
    border-radius: 8px;
    border: none;
    background: ${isDark ? '#2E7BBF' : '#3b82f6'};
    color: #ffffff;
    cursor: pointer;
  `

  let busy = false

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!busy) close()
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      confirmBtn.click()
    }
  }

  function close(): void {
    window.removeEventListener('keydown', onKeydown)
    overlay.remove()
  }

  const setBusy = (value: boolean) => {
    busy = value
    confirmBtn.disabled = value
    cancelBtn.disabled = value
    confirmBtn.style.opacity = value ? '0.65' : '1'
    confirmBtn.style.cursor = value ? 'default' : 'pointer'
    cancelBtn.style.opacity = value ? '0.65' : '1'
    cancelBtn.style.cursor = value ? 'default' : 'pointer'
    confirmBtn.textContent = value
      ? t('imagePrompt.processing', undefined, '请选择图片...')
      : t('imagePrompt.confirm', undefined, '确认')
  }

  cancelBtn.onclick = () => {
    if (busy) return
    close()
  }

  confirmBtn.onclick = async () => {
    if (busy) return
    const content = textarea.value.trim()
    if (!content) {
      errorEl.textContent = t('imagePrompt.emptyContent', undefined, '请输入内容')
      textarea.focus()
      return
    }
    errorEl.textContent = ''
    setBusy(true)
    const result = await runImagePromptImport(config, content)
    if (result.status === 'saved') {
      if (config.showNotification !== false) {
        Notify.showSuccess(t('imagePrompt.saved', undefined, '已写入日记'))
      }
      close()
      return
    }
    if (result.status === 'canceled') {
      setBusy(false)
      textarea.focus()
      return
    }
    setBusy(false)
    errorEl.textContent = result.message || t('imagePrompt.importFailed', undefined, '图片导入失败')
  }

  textarea.addEventListener('input', () => {
    if (errorEl.textContent) errorEl.textContent = ''
  })

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && !busy) close()
  })

  window.addEventListener('keydown', onKeydown)

  buttonRow.appendChild(cancelBtn)
  buttonRow.appendChild(confirmBtn)
  card.appendChild(title)
  card.appendChild(textarea)
  card.appendChild(errorEl)
  card.appendChild(buttonRow)
  overlay.appendChild(card)
  document.body.appendChild(overlay)

  setTimeout(() => textarea.focus(), 50)
}
