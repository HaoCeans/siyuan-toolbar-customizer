import type { ButtonConfig } from '../../toolbarManager'
/**
 * ⑧ 图片快捷导入 — 弹窗输入 + 模板设置（桌面 / 手机共用）
 */
import { t } from '../../i18n/runtime'
import {
  DEFAULT_IMAGE_PROMPT_TEMPLATE,
  resolveImagePromptTemplate,
} from '../../quickNote/imageImport'

let promptSwitchSeq = 0

export function createImagePromptConfigField(button: ButtonConfig): HTMLElement {
  const container = document.createElement('div')
  container.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

  const switchRow = document.createElement('div')
  switchRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 2px 0;'

  const switchId = `image-prompt-switch-${button.id || 'btn'}-${++promptSwitchSeq}`
  const switchLabel = document.createElement('label')
  switchLabel.htmlFor = switchId
  switchLabel.textContent = t('ui.buttonItems.imagePrompt.enable', undefined, '📝 无光标时先弹窗输入内容再选图')
  switchLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background); cursor: pointer;'

  const switchEl = document.createElement('input')
  switchEl.id = switchId
  switchEl.type = 'checkbox'
  switchEl.className = 'b3-switch'
  switchEl.checked = button.imageUploadPromptEnabled === true
  switchEl.style.cssText = 'transform: scale(1.2); flex-shrink: 0; cursor: pointer;'

  switchRow.appendChild(switchLabel)
  switchRow.appendChild(switchEl)

  const templateWrap = document.createElement('div')
  templateWrap.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

  const templateLabel = document.createElement('label')
  templateLabel.textContent = t('ui.buttonItems.imagePrompt.templateLabel', undefined, '模板内容（输入内容 + 图片）')
  templateLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'

  const textarea = document.createElement('textarea')
  textarea.className = 'b3-text-field'
  textarea.value = resolveImagePromptTemplate(button.imageUploadTemplate)
  textarea.placeholder = DEFAULT_IMAGE_PROMPT_TEMPLATE
  textarea.style.cssText = 'resize: vertical; min-height: 68px; font-family: monospace; font-size: 13px; line-height: 1.5;'
  textarea.oninput = () => {
    button.imageUploadTemplate = textarea.value
  }

  const hint = document.createElement('div')
  hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; line-height: 1.7;'
  hint.innerHTML = t('ui.buttonItems.imagePrompt.templateHint', undefined, `
    <div style="font-weight: 500; margin-bottom: 4px;">💡 可用变量：</div>
    <div style="display: grid; grid-template-columns: auto 1fr; gap: 3px 8px; font-family: monospace;">
      <code>{{content}}</code><span>弹窗输入的内容</span>
      <code>{{image}}</code><span>图片 Markdown（![](...)）</span>
      <code>{{imagePath}}</code><span>图片资源路径（仅路径）</span>
      <code>{{date}}</code><span>日期 (2026-01-18)</span>
      <code>{{time}}</code><span>时间 (14:30:45)</span>
      <code>{{datetime}}</code><span>日期时间</span>
      <code>{{week}}</code><span>星期几</span>
      <code>{{newline}}</code><span>换行符</span>
    </div>
    <div style="margin-top: 4px;">前后文字可自由排版；模板漏写 {{content}} / {{image}} 时会自动补齐。</div>
  `)

  const preview = document.createElement('div')
  preview.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); line-height: 1.6;'
  preview.textContent = t('ui.buttonItems.imagePrompt.preview', undefined, '示例：输入「要参加一个会议」→ - [ ] 要参加一个会议（软换行）![](assets/xxx.png)')

  templateWrap.appendChild(templateLabel)
  templateWrap.appendChild(textarea)
  templateWrap.appendChild(hint)
  templateWrap.appendChild(preview)

  const renderVisibility = () => {
    templateWrap.style.display = button.imageUploadPromptEnabled ? 'flex' : 'none'
  }

  switchEl.onchange = () => {
    button.imageUploadPromptEnabled = switchEl.checked
    if (switchEl.checked) {
      const resolved = resolveImagePromptTemplate(button.imageUploadTemplate)
      if (resolved !== (button.imageUploadTemplate || '')) {
        button.imageUploadTemplate = resolved
        textarea.value = resolved
      }
    }
    renderVisibility()
  }

  renderVisibility()
  container.appendChild(switchRow)
  container.appendChild(templateWrap)
  return container
}
