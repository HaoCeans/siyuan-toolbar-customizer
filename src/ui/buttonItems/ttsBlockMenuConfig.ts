/**
 * 朗读按钮设置里的「块菜单」开关。
 *
 * 控制块标菜单 / 长按文字菜单是否显示「从当前块朗读到末尾」，默认关闭。
 * 桌面端与手机端的按钮设置面板共用。
 */

import { t } from '../../i18n/runtime'
import type { ButtonConfig } from '../../toolbarManager'

export function createTtsBlockMenuConfig(button: ButtonConfig): HTMLDivElement {
  const container = document.createElement('div')
  container.style.cssText = 'display: none; flex-direction: column; gap: 6px;'

  const row = document.createElement('div')
  row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

  const label = document.createElement('label')
  label.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
  label.textContent = t('ui.buttonItems.ttsBlockMenu', undefined, '块菜单：从当前块朗读到末尾')

  const switchInput = document.createElement('input')
  switchInput.type = 'checkbox'
  switchInput.className = 'b3-switch'
  switchInput.checked = button.ttsBlockMenu ?? false
  switchInput.onchange = () => {
    button.ttsBlockMenu = switchInput.checked
  }

  row.appendChild(label)
  row.appendChild(switchInput)

  const hint = document.createElement('div')
  hint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
  hint.textContent = t('ui.buttonItems.ttsBlockMenuHint', undefined, '开启后，块标菜单 / 长按文字菜单中显示「从当前块朗读到末尾」（默认关闭）')

  container.appendChild(row)
  container.appendChild(hint)
  return container
}
