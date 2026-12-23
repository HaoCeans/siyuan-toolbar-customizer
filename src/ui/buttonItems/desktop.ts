/**
 * 电脑端按钮列表项模块
 * 负责创建和管理桌面端的按钮配置界面
 */

import { logger } from '@/utils/logger'
import { t } from '../../i18n/runtime'
import { showMessage } from 'siyuan'
import { ButtonConfig, getButtonDisplayName } from '../../toolbarManager'
import { showClickSequenceSelector } from '../clickSequenceSelector'
import {
  createDesktopField,
  createDesktopSelectField,
  createDesktopIconField,
  createLineNumberedTextarea,
  createSwitchField,
  updateIconDisplay
} from '../fields'
import { showConfirmDialog as showConfirmDialogModal } from '../dialog'
import { showIconPicker as showIconPickerModal } from '../iconPicker'
import { createDesktopQuickNoteButtonHint } from '../desktopQuickNoteSettings'
import { createQuickNoteTargetDocIdField } from '../quickNoteDocIdField'
import { createTtsBlockMenuConfig } from './ttsBlockMenuConfig'
import { createImagePromptConfigField } from './imagePromptConfig'

/**
 * 电脑端按钮上下文接口
 * 使用依赖注入模式，提供插件实例的方法访问
 */
export interface DesktopButtonContext {
  isAuthorToolActivated: () => boolean
  showConfirmDialog: (message: string, confirmText?: string) => Promise<boolean>
  showIconPicker: (currentValue: string, onSelect: (icon: string) => void, iconSize?: number) => void
  buttonConfigs: ButtonConfig[]
  desktopButtonConfigs?: ButtonConfig[]
  saveData: (key: string, value: any) => Promise<void>
  recalculateOverflow: () => void
  updateDesktopToolbar?: () => void
}

/**
 * 创建电脑端按钮列表项
 * @param button - 按钮配置对象
 * @param index - 按钮索引
 * @param renderList - 重新渲染列表的回调函数
 * @param configsArray - 按钮配置数组
 * @param context - 依赖注入的上下文对象
 * @returns 按钮列表项元素
 */
export function createDesktopButtonItem(
  button: ButtonConfig,
  index: number,
  renderList: () => void,
  configsArray: ButtonConfig[],
  context: DesktopButtonContext
): HTMLElement {
  const isOverflowButton = button.id === 'overflow-button-desktop'
  const item = document.createElement('div')
  if (isOverflowButton) {
    item.style.cssText = `
      border: 2px solid var(--b3-theme-primary);
      border-radius: 6px;
      padding: 12px;
      background: linear-gradient(135deg, rgba(66, 133, 244, 0.1), rgba(102, 126, 234, 0.08));
      box-shadow: 0 2px 8px rgba(66, 133, 244, 0.2);
      margin-bottom: 8px;
      position: relative;
      transition: all 0.2s ease;
    `
  } else {
    item.style.cssText = `
      border: 1px solid var(--b3-border-color);
      border-radius: 6px;
      padding: 12px;
      background: var(--b3-theme-surface);
      box-shadow: 0 1px 3px rgba(0,0,0,0.05);
      margin-bottom: 8px;
      transition: all 0.2s ease;
    `
  }
  // 扩展工具栏按钮不可拖动
  item.draggable = !isOverflowButton

  let isExpanded = false

  // 拖拽事件
  item.ondragstart = (e) => {
    e.dataTransfer!.effectAllowed = 'move'
    e.dataTransfer!.setData('text/plain', index.toString())
    item.style.opacity = '0.4'
  }

  item.ondragend = (e) => {
    item.style.opacity = '1'
  }

  item.ondragover = (e) => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'move'
    item.style.borderColor = 'var(--b3-theme-primary)'
  }

  item.ondragleave = (e) => {
    item.style.borderColor = 'var(--b3-border-color)'
  }

  item.ondrop = async (e) => {
    e.preventDefault()
    item.style.borderColor = 'var(--b3-border-color)'

    const fromIndex = parseInt(e.dataTransfer!.getData('text/plain'))
    const toIndex = index

    if (fromIndex !== toIndex) {
      // 交换按钮位置
      const sortedButtons = [...configsArray].sort((a, b) => a.sort - b.sort)
      const [movedButton] = sortedButtons.splice(fromIndex, 1)
      sortedButtons.splice(toIndex, 0, movedButton)

      // 重新分配 sort 值
      sortedButtons.forEach((btn, idx) => {
        btn.sort = idx + 1
      })

      // 保存配置到文件
      await context.saveData('desktopButtonConfigs', sortedButtons)

      renderList()
    }
  }

  // 头部
  const header = document.createElement('div')
  header.style.cssText = 'display: flex; align-items: center; gap: 10px; cursor: pointer;'

  const dragHandle = document.createElement('span')
  dragHandle.textContent = '⋮⋮'
  dragHandle.style.cssText = `
    font-size: 18px;
    color: var(--b3-theme-on-surface-light);
    cursor: move;
    flex-shrink: 0;
  `
  dragHandle.title = t('ui.buttonItems.desktop.1', undefined, '拖动排序')

  const iconSpan = document.createElement('span')
  iconSpan.className = 'toolbar-customizer-button-icon'
  iconSpan.style.cssText = `
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 6px;
    background: var(--b3-theme-background);
    font-size: 16px;
    flex-shrink: 0;
  `
  updateIconDisplay(iconSpan, button.icon)

  // 使用 infoDiv 来显示名称和类型描述（手机端风格）
  const infoDiv = document.createElement('div')
  infoDiv.style.cssText = 'flex: 1; min-width: 0;'
  const typeLabels: Record<string, string> = {
    'builtin': t('ui.buttonItems.desktop.2', undefined, '扩展工具栏'),
    'builtin-refresh': t('ui.buttonItems.desktop.3', undefined, '①基础功能：刷新重载全屏【简单】'),
    'template': t('ui.buttonItems.desktop.4', undefined, '②手写模板插入【简单】'),
    'shortcut': t('ui.buttonItems.desktop.5', undefined, '③电脑端快捷键【简单】'),
    'quick-note': t('ui.buttonItems.desktop.6', undefined, '④一键记事弹窗【简单】'),
    'click-sequence': t('ui.buttonItems.desktop.7', undefined, '⑤自动化模拟点击【难】'),
    'author-tool': t('ui.buttonItems.desktop.8', undefined, '⑥鲸鱼定制工具箱')
  }
  const typeLabel = typeLabels[button.type] || button.type
  const isAuthorTool = button.type === 'author-tool'
  const typeStyle = isAuthorTool
    ? 'font-size: 11px; color: #a855f7; font-weight: 600;'
    : 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
  infoDiv.innerHTML = `
    <div style="font-weight: 500; font-size: 14px; color: var(--b3-theme-on-background); margin-bottom: 4px;">${getButtonDisplayName(button)}</div>
    <div style="${typeStyle}">
      ${typeLabel}
    </div>
  `

  const expandIcon = document.createElement('span')
  expandIcon.textContent = '▼'
  expandIcon.style.cssText = `
    font-size: 10px;
    color: var(--b3-theme-on-surface-light);
    transition: transform 0.2s ease;
    flex-shrink: 0;
  `

  const deleteBtn = document.createElement('button')
  deleteBtn.className = 'b3-button b3-button--text'
  deleteBtn.textContent = t('ui.buttonItems.desktop.9', undefined, '删除')
  deleteBtn.style.cssText = `
    padding: 4px 10px;
    font-size: 12px;
    color: var(--b3-card-error-color);
    flex-shrink: 0;
    border-radius: 4px;
  `
  deleteBtn.onclick = async (e) => {
    e.stopPropagation()
    if (await context.showConfirmDialog(t('ui.buttonItems.desktop.deleteConfirm', { buttonName: getButtonDisplayName(button) }, '确定删除"{buttonName}"？'), t('dialog.delete', undefined, '删除'))) {
      // 从配置数组中删除
      const realIndex = configsArray.findIndex(btn => btn.id === button.id)
      if (realIndex !== -1) {
        configsArray.splice(realIndex, 1)
        // 确保排序值连续
        configsArray.sort((a, b) => a.sort - b.sort).forEach((btn, idx) => {
          btn.sort = idx + 1
        })
        renderList()
      }
    }
  }

  // 启用/禁用开关
  const enabledToggle = document.createElement('input')
  enabledToggle.type = 'checkbox'
  enabledToggle.className = 'b3-switch'
  enabledToggle.checked = button.enabled !== false
  enabledToggle.style.cssText = 'transform: scale(0.8); flex-shrink: 0; cursor: pointer;'
  enabledToggle.title = button.enabled !== false ? t('ui.buttonItems.desktop.10', undefined, '点击禁用按钮') : t('ui.buttonItems.desktop.11', undefined, '点击启用按钮')
  enabledToggle.onclick = (e) => {
    e.stopPropagation()
    button.enabled = enabledToggle.checked
    enabledToggle.title = enabledToggle.checked ? t('ui.buttonItems.desktop.12', undefined, '点击禁用按钮') : t('ui.buttonItems.desktop.13', undefined, '点击启用按钮')
    // 更新按钮项的透明度
    item.style.opacity = enabledToggle.checked ? '1' : '0.5'
    // 通知父级刷新，同步更新预览
    renderList()
  }
  // 根据启用状态设置透明度
  if (button.enabled === false) {
    item.style.opacity = '0.5'
  }

  // 扩展工具栏按钮不显示拖动手柄和删除按钮
  if (!isOverflowButton) {
    header.appendChild(dragHandle)
  }
  header.appendChild(iconSpan)
  header.appendChild(infoDiv)
  header.appendChild(expandIcon)
  header.appendChild(enabledToggle)
  if (!isOverflowButton) {
    header.appendChild(deleteBtn)
  }

  // 编辑表单
  const editForm = document.createElement('div')
  editForm.className = 'toolbar-customizer-edit-form'
  editForm.style.cssText = `
    display: none;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--b3-border-color);
    gap: 10px;
    flex-direction: column;
  `

  // 名称输入框
  const nameField = createDesktopField(t('ui.buttonItems.desktop.14', undefined, '名称'), button.name, t('ui.buttonItems.desktop.15', undefined, '按钮显示名称'), (v) => {
    button.name = v
    infoDiv.querySelector('div:first-child')!.textContent = v
  })
  editForm.appendChild(nameField)

  // 扩展工具栏按钮：显示层数、每层按钮数量、工具栏高度配置
  if (isOverflowButton) {
    const overflowContainer = document.createElement('div')
    overflowContainer.style.cssText = `
      padding: 12px;
      border: 2px solid var(--b3-theme-primary);
      border-radius: 6px;
      background: linear-gradient(135deg, rgba(66, 133, 244, 0.1), rgba(102, 126, 234, 0.08));
      display: flex; flex-direction: column; gap: 10px;
    `

    // 层数设置
    const layersField = createDesktopField(t('ui.buttonItems.desktop.16', undefined, '扩展工具栏层数'), (button.layers || 1).toString(), t('ui.buttonItems.desktop.17', undefined, '1-5层'), (v) => {
      let num = parseInt(v) || 1
      if (num < 1) num = 1
      if (num > 5) num = 5
      button.layers = num
      // 确保 buttonsPerLayer 长度匹配
      if (!button.buttonsPerLayer) button.buttonsPerLayer = [8, 5, 5, 5, 5]
      while (button.buttonsPerLayer.length < num + 1) {
        button.buttonsPerLayer.push(5)
      }
      context.recalculateOverflow()
      renderList()
    }, 'number')
    layersField.querySelector('input')!.min = '1'
    layersField.querySelector('input')!.max = '5'
    overflowContainer.appendChild(layersField)

    // 每层按钮数量配置
    const buttonsPerLayer = button.buttonsPerLayer || [8, 5, 5, 5, 5]
    const layerCount = button.layers || 1
    const bplContainer = document.createElement('div')
    bplContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

    const bplTitle = document.createElement('div')
    bplTitle.style.cssText = 'font-size: 13px; font-weight: 600; color: var(--b3-theme-primary);'
    bplTitle.textContent = t('ui.buttonItems.desktop.18', undefined, '📊 每层按钮数量')
    bplContainer.appendChild(bplTitle)

    for (let i = 0; i <= layerCount; i++) {
      const row = document.createElement('div')
      row.style.cssText = 'display: flex; align-items: center; gap: 8px;'
      const label = document.createElement('span')
      label.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 80px;'
      label.textContent = i === 0
        ? t('ui.buttonItems.desktop.19', undefined, '主工具栏')
        : t('ui.buttonItems.desktop.layerLabel', { layer: i }, `第 ${i} 层`)
      const input = document.createElement('input')
      input.type = 'number'
      input.className = 'b3-text-field'
      input.value = String(buttonsPerLayer[i] ?? (i === 0 ? 8 : 5))
      input.min = '0'
      input.max = '30'
      input.style.cssText = 'width: 60px; font-size: 13px; padding: 4px 8px;'
      input.onchange = () => {
        if (!button.buttonsPerLayer) button.buttonsPerLayer = [8, 5, 5, 5, 5]
        const val = parseInt(input.value)
        button.buttonsPerLayer[i] = isNaN(val) ? (i === 0 ? 8 : 5) : val
        context.recalculateOverflow()
        context.updateDesktopToolbar?.()
      }
      row.appendChild(label)
      row.appendChild(input)
      bplContainer.appendChild(row)
    }
    overflowContainer.appendChild(bplContainer)

    // 扩展工具栏高度
    const heightField = createDesktopField(t('ui.buttonItems.desktop.20', undefined, '扩展工具栏高度 (px)'), (button.overflowToolbarHeight || 32).toString(), '32', (v) => {
      button.overflowToolbarHeight = parseInt(v) || 32
    }, 'number')
    overflowContainer.appendChild(heightField)

    // 扩展工具栏宽度
    const widthField = createDesktopField(t('ui.buttonItems.desktop.21', undefined, '扩展工具栏宽度 (px)'), (button.overflowToolbarWidth || 0).toString(), '0', (v) => {
      button.overflowToolbarWidth = Math.min(parseInt(v) || 0, 1300)
    }, 'number')
    overflowContainer.appendChild(widthField)

    // 打开动态动画开关
    const animRow = document.createElement('div')
    animRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'
    const animLabel = document.createElement('span')
    animLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 120px;'
    animLabel.textContent = t('ui.buttonItems.desktop.22', undefined, '打开动态动画')
    const animToggle = document.createElement('input')
    animToggle.type = 'checkbox'
    animToggle.className = 'b3-switch'
    animToggle.checked = button.overflowAnimation !== false  // 默认开启
    animToggle.onchange = async () => {
      button.overflowAnimation = animToggle.checked
      await context.saveData('desktopButtonConfigs', context.desktopButtonConfigs)
    }
    animRow.appendChild(animLabel)
    animRow.appendChild(animToggle)
    overflowContainer.appendChild(animRow)

    // 说明文字
    const descDiv = document.createElement('div')
    descDiv.style.cssText = `
      margin-top: 8px; padding: 10px; background: var(--b3-theme-background);
      border-radius: 4px; font-size: 12px; line-height: 1.6; color: var(--b3-theme-on-surface);
    `
    descDiv.innerHTML = `
      <div style="font-weight: 600; margin-bottom: 6px; color: var(--b3-theme-primary);">${t('ui.buttonItems.desktop.overflowHelpTitle', undefined, '💡 扩展工具栏说明')}</div>
      <div>• <strong>${t('ui.buttonItems.desktop.overflowHelpOff', undefined, '关闭按钮')}</strong>：${t('ui.buttonItems.desktop.overflowHelpOffDesc', undefined, '只显示主工具栏按钮')}</div>
      <div>• <strong>${t('ui.buttonItems.desktop.overflowHelpOn', undefined, '开启按钮')}</strong>：${t('ui.buttonItems.desktop.overflowHelpOnDesc', undefined, '工具栏显示"⋯"按钮')}</div>
      <div>• <strong>${t('ui.buttonItems.desktop.overflowHelpClick', undefined, '点击"⋯"')}</strong>：${t('ui.buttonItems.desktop.overflowHelpClickDesc', undefined, '弹出扩展工具栏')}</div>
      <div>• ${t('ui.buttonItems.desktop.overflowHelpSort', undefined, '按 sort 排序后，前 N 个在主工具栏，接下来 M 个在第1层，以此类推')}</div>
      <div>• ${t('ui.buttonItems.desktop.overflowHelpBg', undefined, '背景颜色跟随主工具栏')}</div>
    `
    overflowContainer.appendChild(descDiv)

    editForm.appendChild(overflowContainer)
  }

  // 类型选择和类型相关字段（溢出按钮跳过）
  if (!isOverflowButton) {
  // 构建功能类型选项数组（根据激活状态决定是否显示鲸鱼定制工具箱）
  const typeOptions = [
    { value: 'builtin-refresh', label: t('ui.buttonItems.desktop.23', undefined, '①基础功能：刷新重载全屏【简单】') },
    { value: 'template', label: t('ui.buttonItems.desktop.24', undefined, '②手写模板插入【简单】') },
    { value: 'shortcut', label: t('ui.buttonItems.desktop.25', undefined, '③电脑端快捷键【简单】') },
    { value: 'quick-note', label: t('ui.buttonItems.desktop.26', undefined, '④一键记事弹窗【简单】') },
    { value: 'click-sequence', label: t('ui.buttonItems.desktop.27', undefined, '⑤自动化模拟点击【难】') }
  ]
  if (context.isAuthorToolActivated()) {
    typeOptions.push(
      { value: 'author-tool', label: t('ui.buttonItems.desktop.28', undefined, '⑥鲸鱼定制工具箱') }
    )
  } else {
    // 未激活时：toggle-lock / slide-comment 显示"免费试用"，其他显示"跳转激活"
    const isFreeTrial = button.type === 'author-tool' && (button.authorToolSubtype === 'toggle-lock' || button.authorToolSubtype === 'slide-comment')
    typeOptions.push({
      value: 'author-tool',
      label: isFreeTrial ? t('ui.buttonItems.desktop.29', undefined, '⑥鲸鱼定制工具箱（免费试用）') : t('ui.buttonItems.desktop.30', undefined, '⑥鲸鱼定制工具箱（跳转激活）')
    })
  }

	  const typeSelectField = createDesktopSelectField(t('ui.buttonItems.desktop.31', undefined, '选择功能'), button.type, typeOptions, (v) => {
	    // 选择鲸鱼定制工具箱但未激活：仅 toggle-lock / slide-comment 允许，其他跳转激活
	    if (v === 'author-tool' && !context.isAuthorToolActivated()) {
	      const isFreeTrial2 = button.authorToolSubtype === 'toggle-lock' || button.authorToolSubtype === 'slide-comment'
	      if (isFreeTrial2) {
	        // 免费试用：允许切换类型
	        button.type = v as any
      } else {
        // 其他情况：恢复原值，跳转激活页
        const selectElement = typeSelectField.querySelector('select') as HTMLSelectElement
        if (selectElement) { selectElement.value = button.type || 'builtin-refresh' }
        requestAnimationFrame(() => {
          const activationTab = document.querySelector('button[data-tab="activation"]') as HTMLElement
          if (activationTab) activationTab.click()
        })
        const newForm = document.createElement('div')
        newForm.className = 'toolbar-customizer-edit-form'
        newForm.style.cssText = editForm.style.cssText
        newForm.style.display = item.dataset.expanded === 'true' ? 'flex' : 'none'
        populateDesktopEditForm(newForm, button, iconSpan, infoDiv, item, renderList, context)
        editForm.replaceWith(newForm)
        return
      }
    } else {
    button.type = v as any
    }

    // 保存当前展开状态
    const wasExpanded = item.dataset.expanded === 'true'

    // 重新渲染表单
    const newForm = document.createElement('div')
    newForm.className = 'toolbar-customizer-edit-form'
    newForm.style.cssText = editForm.style.cssText
    newForm.style.display = wasExpanded ? 'flex' : 'none'
    populateDesktopEditForm(newForm, button, iconSpan, infoDiv, item, renderList, context)
    editForm.replaceWith(newForm)

    // 更新类型描述显示
    const typeDesc = infoDiv.querySelector('div:last-child')
    if (typeDesc) {
      const typeLabels: Record<string, string> = {
        'builtin': t('ui.buttonItems.desktop.32', undefined, '扩展工具栏'),
        'builtin-refresh': t('ui.buttonItems.desktop.33', undefined, '①基础功能：刷新重载全屏【简单】'),
        'template': t('ui.buttonItems.desktop.34', undefined, '②手写模板插入【简单】'),
        'shortcut': t('ui.buttonItems.desktop.35', undefined, '③电脑端快捷键【简单】'),
        'quick-note': t('ui.buttonItems.desktop.36', undefined, '④一键记事弹窗【简单】'),
        'click-sequence': t('ui.buttonItems.desktop.37', undefined, '⑤自动化模拟点击【难】'),
        'author-tool': t('ui.buttonItems.desktop.38', undefined, '⑥鲸鱼定制工具箱')
      }
      typeDesc.textContent = typeLabels[button.type] || button.type
    }
  });

  editForm.appendChild(typeSelectField);

  // 给未激活的鲸鱼定制工具箱选项添加特殊样式
  if (!context.isAuthorToolActivated()) {
    requestAnimationFrame(() => {
      const selectElement = typeSelectField.querySelector('select') as HTMLSelectElement;
      if (selectElement) {
        const options = selectElement.querySelectorAll('option');
        options.forEach(option => {
          if (option.value === 'author-tool') {
            option.style.cssText = 'background-color: rgba(139, 92, 246, 0.15); color: #8b5cf6; font-style: italic;';
          }
        });
      }
    });
  }

  // 电脑端隐藏'思源内置功能'类型，代码保留以便后续使用
  if (button.type === 'builtin-refresh') {
    const builtinRefreshContainer = document.createElement('div')
    builtinRefreshContainer.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'
  
    // 功能选择标题
    const titleLabel = document.createElement('label')
    titleLabel.textContent = t('ui.buttonItems.desktop.39', undefined, '选择功能')
    titleLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-surface);'
    builtinRefreshContainer.appendChild(titleLabel)
  
    // 创建三个功能按钮容器
    const buttonsContainer = document.createElement('div')
    buttonsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'
  
    // 定义三个功能选项
    const refreshOptions = [
      { value: 'refresh', label: t('ui.buttonItems.desktop.40', undefined, '① 刷新文档'), desc: t('ui.buttonItems.desktop.41', undefined, '重新加载当前编辑的文档') },
      { value: 'reload', label: t('ui.buttonItems.desktop.42', undefined, '② 重载思源'), desc: t('ui.buttonItems.desktop.43', undefined, '重新启动思源应用') },
      { value: 'fullscreen', label: t('ui.buttonItems.desktop.44', undefined, '③ 思源全屏切换'), desc: t('ui.buttonItems.desktop.45', undefined, '思源在全屏和普通模式之间切换') },
      { value: 'doc-fullscreen', label: t('ui.buttonItems.desktop.46', undefined, '④ 文档全屏切换'), desc: t('ui.buttonItems.desktop.47', undefined, '文档在全屏和普通模式之间切换') }
    ]
  
    // 创建每个功能的按钮组
    refreshOptions.forEach(option => {
      const optionDiv = document.createElement('div')
      optionDiv.style.cssText = `
        display: flex; align-items: center; gap: 10px; 
        padding: 8px; 
        border: 1px solid ${button.builtinRefreshType === option.value ? 'var(--b3-theme-primary)' : 'var(--b3-border-color)'}; 
        border-radius: 6px; 
        cursor: pointer; 
        background: ${button.builtinRefreshType === option.value ? 'rgba(59, 130, 246, 0.1)' : 'transparent'};
      `
  
      const radio = document.createElement('input')
      radio.type = 'radio'
      radio.name = 'builtinRefreshType'
      radio.value = option.value
      radio.checked = button.builtinRefreshType === option.value
      radio.style.cssText = 'transform: scale(1.2);'
  
      const labelDiv = document.createElement('div')
      labelDiv.style.cssText = 'flex: 1;'
  
      const label = document.createElement('div')
      label.textContent = option.label
      label.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
  
      const desc = document.createElement('div')
      desc.textContent = option.desc
      desc.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); margin-top: 2px;'
  
      // 点击事件处理
      optionDiv.onclick = () => {
        // 清除其他选中状态
        const allRadios = buttonsContainer.querySelectorAll('input[type="radio"]')
        allRadios.forEach(r => (r as HTMLInputElement).checked = false)
  
        // 清除所有选项的选中样式
        const allOptionDivs = buttonsContainer.children
        for (let i = 0; i < allOptionDivs.length; i++) {
          const div = allOptionDivs[i] as HTMLElement
          div.style.borderColor = 'var(--b3-border-color)'
          div.style.backgroundColor = 'transparent'
        }
  
        // 选中当前项
        radio.checked = true
        button.builtinRefreshType = option.value as 'refresh' | 'reload' | 'fullscreen'
  
        // 设置当前选项的选中样式
        optionDiv.style.borderColor = 'var(--b3-theme-primary)'
        optionDiv.style.backgroundColor = 'rgba(59, 130, 246, 0.1)'
      }
  
      // 默认选中样式
      if (radio.checked) {
        optionDiv.style.borderColor = 'var(--b3-theme-primary)'
        optionDiv.style.backgroundColor = 'rgba(59, 130, 246, 0.1)'
      }
  
      labelDiv.appendChild(label)
      labelDiv.appendChild(desc)
      optionDiv.appendChild(radio)
      optionDiv.appendChild(labelDiv)
      buttonsContainer.appendChild(optionDiv)
    })
  
    builtinRefreshContainer.appendChild(buttonsContainer)
  
    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
    hint.textContent = t('ui.buttonItems.desktop.48', undefined, '💡 选择要执行的思源功能')
    builtinRefreshContainer.appendChild(hint)
  
    editForm.appendChild(builtinRefreshContainer)
  } else if (button.type === 'template') {
    const templateField = document.createElement('div')
    templateField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'
    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.49', undefined, '模板内容')
    label.style.cssText = 'font-size: 13px;'
    const textarea = document.createElement('textarea')
    textarea.className = 'b3-text-field'
    textarea.value = button.template || ''
    textarea.style.cssText = 'resize: vertical; min-height: 80px;'
    textarea.onchange = () => { button.template = textarea.value }

    // 添加变量说明
    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; margin-top: 4px;'
    hint.innerHTML = `
      <div style="font-weight: 500; margin-bottom: 4px;">${t('ui.buttonItems.desktop.templateVarsHelp', undefined, '💡 支持的模板变量：')}</div>
      <div style="display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-family: monospace;">
        <code>{{date}}</code><span>${t('ui.buttonItems.desktop.templateVarDate', undefined, '当前日期 (2026-01-18)')}</span>
        <code>{{time}}</code><span>${t('ui.buttonItems.desktop.templateVarTime', undefined, '当前时间 (14:30:45)')}</span>
        <code>{{datetime}}</code><span>${t('ui.buttonItems.desktop.templateVarDatetime', undefined, '日期时间 (2026-01-18 14:30:45)')}</span>
        <code>{{year}}</code><span>${t('ui.buttonItems.desktop.templateVarYear', undefined, '年份 (2026)')}</span>
        <code>{{month}}</code><span>${t('ui.buttonItems.desktop.templateVarMonth', undefined, '月份 (01)')}</span>
        <code>{{day}}</code><span>${t('ui.buttonItems.desktop.templateVarDay', undefined, '日期 (18)')}</span>
        <code>{{hour}}</code><span>${t('ui.buttonItems.desktop.templateVarHour', undefined, '小时 (14)')}</span>
        <code>{{minute}}</code><span>${t('ui.buttonItems.desktop.templateVarMinute', undefined, '分钟 (30)')}</span>
        <code>{{second}}</code><span>${t('ui.buttonItems.desktop.templateVarSecond', undefined, '秒 (45)')}</span>
        <code>{{week}}</code><span>${t('ui.buttonItems.desktop.templateVarWeek', undefined, '星期几 (星期六)')}</span>
        <code>{{timestamp}}</code><span>${t('ui.buttonItems.desktop.templateVarTimestamp', undefined, 'Unix时间戳 (毫秒)')}</span>
        <code>{{newline}}</code><span>${t('ui.buttonItems.desktop.templateVarNewline', undefined, '换行符')}</span>
      </div>
    `

    // 笔记本ID配置（可选）
    const notebookIdLabel = document.createElement('label')
    notebookIdLabel.textContent = t('ui.buttonItems.desktop.50', undefined, '📚 追加到每日笔记（可选）')
    notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 12px;'
    
    const notebookIdInput = document.createElement('input')
    notebookIdInput.type = 'text'
    notebookIdInput.className = 'b3-text-field'
    notebookIdInput.placeholder = t('ui.buttonItems.desktop.51', undefined, '笔记本ID，留空则在当前编辑器光标位置插入')
    notebookIdInput.value = button.templateNotebookId || ''
    notebookIdInput.style.cssText = 'font-size: 13px;'
    notebookIdInput.onchange = () => { button.templateNotebookId = notebookIdInput.value }
    
    const notebookIdHint = document.createElement('div')
    notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    notebookIdHint.textContent = t('ui.buttonItems.desktop.52', undefined, '💡 填写笔记本ID后，点击按钮将直接追加到该笔记本的每日笔记；留空则需先选择编辑器')

    templateField.appendChild(label)
    templateField.appendChild(textarea)
    templateField.appendChild(hint)
    templateField.appendChild(notebookIdLabel)
    templateField.appendChild(notebookIdInput)
    templateField.appendChild(notebookIdHint)
    // 写入位置：默认追加到日记末尾，开关打开则插到日记最前面
    templateField.appendChild(createSwitchField(
      t('ui.buttonItems.templateDailyNoteTop', undefined, '⬆️ 追加到每日笔记顶部（关闭＝追加到末尾）'),
      button.templateDailyNotePosition === 'top',
      (value) => { button.templateDailyNotePosition = value ? 'top' : 'bottom' },
    ))

    // 显示在右键菜单开关
    const contextMenuItem = document.createElement('div')
    contextMenuItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px;'
    const contextMenuLabel = document.createElement('label')
    contextMenuLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface);'
    contextMenuLabel.textContent = t('ui.buttonItems.desktop.53', undefined, '📋 显示在文本右键菜单')
    const contextMenuSwitch = document.createElement('input')
    contextMenuSwitch.type = 'checkbox'
    contextMenuSwitch.className = 'b3-switch'
    contextMenuSwitch.checked = button.showInContextMenu ?? false
    contextMenuSwitch.onchange = () => { button.showInContextMenu = contextMenuSwitch.checked }
    contextMenuItem.appendChild(contextMenuLabel)
    contextMenuItem.appendChild(contextMenuSwitch)
    templateField.appendChild(contextMenuItem)

    editForm.appendChild(templateField)
  }

  if (button.type === 'click-sequence') {
    // 点击序列配置
    const clickSequenceField = document.createElement('div')
    clickSequenceField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'

    // 标签行容器（包含标签和选择按钮）
    const labelRow = document.createElement('div')
    labelRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px;'

    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.54', undefined, '点击序列（每行一个选择器）')
    label.style.cssText = 'font-size: 13px;'
    labelRow.appendChild(label)

    // 预设按钮
    const presetBtn = document.createElement('button')
    presetBtn.className = 'b3-button b3-button--outline'
    presetBtn.textContent = t('ui.buttonItems.desktop.55', undefined, '选择模板')
    presetBtn.style.cssText = 'padding: 4px 12px; font-size: 12px; white-space: nowrap;'
    presetBtn.onclick = () => {
      showClickSequenceSelector({
        platform: 'desktop',
        onSelect: (sequence) => {
          const textarea = textareaContainer.querySelector('textarea') as HTMLTextAreaElement
          if (textarea) {
            textarea.value = sequence.join('\n')
            button.clickSequence = sequence
            // 更新行号显示
            ;(textareaContainer as any).updateLineNumbers()
          }
        }
      })
    }
    labelRow.appendChild(presetBtn)

    clickSequenceField.appendChild(labelRow)

    // 创建带行号的 textarea
    const textareaContainer = createLineNumberedTextarea(
      button.clickSequence?.join('\n') || '',
      (value) => {
        button.clickSequence = value.split('\n').filter(line => line.trim())
      }
    )
    clickSequenceField.appendChild(textareaContainer)

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
    hint.innerHTML = t('ui.buttonItems.desktop.clickSequenceHelp')
    clickSequenceField.appendChild(hint)

    editForm.appendChild(clickSequenceField)
  }

  if (button.type === 'quick-note') {
    editForm.appendChild(createDesktopQuickNoteButtonHint())
    editForm.appendChild(createQuickNoteTargetDocIdField(button))
  }

  if (button.type === 'shortcut') {
    // 快捷键配置
    const shortcutField = document.createElement('div')
    shortcutField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'

    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.56', undefined, '快捷键组合')
    label.style.cssText = 'font-size: 13px;'
    shortcutField.appendChild(label)

    const input = document.createElement('input')
    input.className = 'b3-text-field fn__flex-1'
    input.type = 'text'
    input.placeholder = t('ui.buttonItems.desktop.57', undefined, '快捷键格式：Alt+5 / Ctrl+B等')
    input.value = button.shortcutKey || ''
    input.style.cssText = 'font-family: monospace;'
    input.onchange = () => { button.shortcutKey = input.value }

    shortcutField.appendChild(input)

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; overflow-x: auto;'
    hint.innerHTML = `
      <table style="width: 100%; border-collapse: collapse; font-family: monospace;">
        <tr><td>💡${t('ui.buttonItems.desktop.shortcutHelp', undefined, '更多快捷键，请查看：思源桌面端➡设置➡快捷键')}</td></tr>
        <tr><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">${t('ui.buttonItems.desktop.shortcutKey', undefined, '快捷键')}</th><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">${t('ui.buttonItems.desktop.shortcutFunction', undefined, '功能')}</th></tr>
        <tr><td><code>Alt+5</code></td><td>${t('ui.buttonItems.desktop.shortcutDiary', undefined, '打开日记')}</td></tr>
        <tr><td><code>Alt+P</code></td><td>${t('ui.buttonItems.desktop.shortcutSettings', undefined, '打开设置')}</td></tr>
        <tr><td><code>Alt+Shift+P</code></td><td>${t('ui.buttonItems.desktop.shortcutCommand', undefined, '命令面板')}</td></tr>
        <tr><td><code>Ctrl+P</code></td><td>${t('ui.buttonItems.desktop.shortcutGlobalSearch', undefined, '全局搜索')}</td></tr>
        <tr><td><code>Ctrl+F</code></td><td>${t('ui.buttonItems.desktop.shortcutDocSearch', undefined, '当前文档搜索')}</td></tr>
        <tr><td><code>Ctrl+H</code></td><td>${t('ui.buttonItems.desktop.shortcutReplace', undefined, '替换')}</td></tr>
        <tr><td><code>Ctrl+N</code></td><td>${t('ui.buttonItems.desktop.shortcutNewDoc', undefined, '新建文档')}</td></tr>
        <tr><td><code>Alt+1</code></td><td>${t('ui.buttonItems.desktop.shortcutFileTree', undefined, '文件树')}</td></tr>
        <tr><td><code>Alt+2</code></td><td>${t('ui.buttonItems.desktop.shortcutOutline', undefined, '大纲')}</td></tr>
        <tr><td><code>Alt+3</code></td><td>${t('ui.buttonItems.desktop.shortcutBookmark', undefined, '书签')}</td></tr>
        <tr><td><code>Alt+4</code></td><td>${t('ui.buttonItems.desktop.shortcutTag', undefined, '标签')}</td></tr>
        <tr><td><code>Alt+7</code></td><td>${t('ui.buttonItems.desktop.shortcutBacklink', undefined, '反向链接')}</td></tr>
        <tr><td><code>Ctrl+W</code></td><td>${t('ui.buttonItems.desktop.shortcutCloseTab', undefined, '关闭标签页')}</td></tr>
      </table>
    `

    shortcutField.appendChild(hint)
    editForm.appendChild(shortcutField)
  }

  if (button.type === 'author-tool') {
    // 鲸鱼定制工具箱配置
    const authorToolField = document.createElement('div')
    authorToolField.style.cssText = 'display: flex; flex-direction: column; gap: 12px; padding: 12px; background: linear-gradient(135deg, rgba(139, 92, 246, 0.1), rgba(59, 130, 246, 0.08)); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 6px;'

    const header = document.createElement('div')
    header.style.cssText = 'display: flex; align-items: center; gap: 8px;'
    header.innerHTML = t('ui.buttonItems.desktop.58', undefined, '<span style="font-size: 16px;">🔐</span><span style="font-weight: 600; color: #8b5cf6;">鲸鱼定制工具箱配置</span>')
    authorToolField.appendChild(header)

    const desc = document.createElement('div')
    desc.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface-light);'
    desc.textContent = t('ui.buttonItems.desktop.59', undefined, '选择功能类型并配置相关参数。')
    authorToolField.appendChild(desc)

    // 子类型选择
    const subtypeLabel = document.createElement('label')
    subtypeLabel.textContent = t('ui.buttonItems.desktop.60', undefined, '功能类型')
    subtypeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    authorToolField.appendChild(subtypeLabel)

    const subtypeSelect = document.createElement('select')
    subtypeSelect.className = 'b3-text-field'
    subtypeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
    const currentSubtype = button.authorToolSubtype || 'button-sequence'
    subtypeSelect.innerHTML = `
      <option value="button-sequence" ${currentSubtype === 'button-sequence' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeButtonSequence', undefined, '① 连续点击自定义按钮')}</option>
      <option value="open-doc" ${currentSubtype === 'open-doc' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeOpenDoc', undefined, '② 打开指定ID块')}</option>
      <option value="database" ${currentSubtype === 'database' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDatabase', undefined, '③ 数据库悬浮弹窗')}</option>
      <option value="diary" ${currentSubtype === 'diary' || currentSubtype === 'diary-top' || currentSubtype === 'diary-bottom' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDiary', undefined, '④ 日记顶部或底部')}</option>
      <option value="life-log" ${currentSubtype === 'life-log' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeLifeLog', undefined, '⑤ 叶归LifeLog适配')}</option>
      <option value="popup-select" ${currentSubtype === 'popup-select' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypePopup', undefined, '⑥ 弹窗框模板选择')}</option>
      <option value="scroll-doc" ${currentSubtype === 'scroll-doc' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeScroll', undefined, '⑦ 滚动文档顶部或底部')}</option>
      <option value="image-upload" ${currentSubtype === 'image-upload' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeImage', undefined, '⑧ 图片快捷导入')}</option>
      <option value="mobile-tabs" ${currentSubtype === 'mobile-tabs' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeTabs', undefined, '⑨ 悬浮标签页Tab')}</option>
      <option value="mobile-outline" ${currentSubtype === 'mobile-outline' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeOutline', undefined, '⑩ 悬浮大纲')}</option>
      <option value="doc-nav" ${currentSubtype === 'doc-nav' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDocNav', undefined, '⑪ 前一篇/后一篇文档')}</option>
	      <option value="slide-comment" ${currentSubtype === 'slide-comment' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeComment', undefined, '⑫ 滑动快速批注')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.desktop.trial', undefined, '（免费试用）')}</option>
	      <option value="tts" ${currentSubtype === 'tts' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeTts', undefined, '⑬ 文档朗读')}</option>
	      <option value="clear-empty-blocks" ${currentSubtype === 'clear-empty-blocks' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeClear', undefined, '⑭ 一键清理空块')}</option>
	      <option value="toggle-lock" ${currentSubtype === 'toggle-lock' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeLock', undefined, '⑮ 沉浸阅读模式')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.desktop.trial', undefined, '（免费试用）')}</option>
	      <option value="quick-attach" ${currentSubtype === 'quick-attach' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeAttach', undefined, '⑯ 快速添加附件')}</option>
	    `
	    subtypeSelect.onchange = () => {
	      button.authorToolSubtype = subtypeSelect.value as any
		      // 未激活时仅允许 toggle-lock / slide-comment
		      if (!context.isAuthorToolActivated() && subtypeSelect.value !== 'toggle-lock' && subtypeSelect.value !== 'slide-comment') {
		        subtypeSelect.value = 'toggle-lock'
		        button.authorToolSubtype = 'toggle-lock'
		        // 未激活提示（避免静默回弹让用户以为"点了没反应"）
		        showMessage(t('notification.activationRequired', undefined, '🔒 此功能需激活，请在「插件设置 → 激活与权益」中激活'), 2500, 'error')
		      }
	      // 刷新表单以显示/隐藏相关配置
	      if ((subtypeSelect as any).refreshForm) {
        (subtypeSelect as any).refreshForm()
      }
    }
    authorToolField.appendChild(subtypeSelect)

    // 打开指定ID块配置区
    const docConfigDiv = document.createElement('div')
    docConfigDiv.id = 'open-doc-config'
    docConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    // 目标块ID
    const docIdLabel = document.createElement('label')
    docIdLabel.textContent = t('ui.buttonItems.desktop.61', undefined, '📄 目标块ID')
    docIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    docConfigDiv.appendChild(docIdLabel)

    const docIdInput = document.createElement('input')
    docIdInput.type = 'text'
    docIdInput.className = 'b3-text-field'
    docIdInput.placeholder = t('ui.buttonItems.desktop.62', undefined, '如: 20251215234003-j3i7wjc 或 20251215234003-j3i7wjc-a1b2c3')
    docIdInput.value = button.targetDocId || ''
    docIdInput.style.cssText = 'font-size: 13px;'
    docIdInput.onchange = () => { button.targetDocId = docIdInput.value }
    docConfigDiv.appendChild(docIdInput)

    const docIdHint = document.createElement('div')
    docIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    docIdHint.textContent = t('ui.buttonItems.desktop.63', undefined, '💡 支持文档ID（打开文档）或块ID（打开文档并定位到该块）')
    docConfigDiv.appendChild(docIdHint)

    authorToolField.appendChild(docConfigDiv)

    // 数据库悬浮弹窗配置区
    const dbConfigDiv = document.createElement('div')
    dbConfigDiv.id = 'db-config'
    dbConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 10px; background: color-mix(in srgb, var(--b3-theme-on-surface) 8%, transparent); border-radius: 6px;'

    // 日记底部配置区（说明 + 笔记本ID + 等待时间配置）
    const diaryConfigDiv = document.createElement('div')
    diaryConfigDiv.id = 'diary-config'
    diaryConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 15px; background: linear-gradient(135deg, rgba(34, 197, 94, 0.1), rgba(59, 130, 246, 0.1)); border-radius: 8px; border: 1px solid rgba(34, 197, 94, 0.3);'

    const diaryTitle = document.createElement('div')
    diaryTitle.style.cssText = 'font-size: 14px; font-weight: 600; color: #22c55e; display: flex; align-items: center; gap: 8px;'
    diaryTitle.innerHTML = t('ui.buttonItems.desktop.64', undefined, '<span>📇</span><span>功能说明</span>')
    diaryConfigDiv.appendChild(diaryTitle)

    const diaryDesc = document.createElement('div')
    diaryDesc.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); line-height: 1.6;'
    diaryDesc.innerHTML = t('ui.buttonItems.desktop.65', undefined, '此功能会：<br>1. 使用快捷键 <b>Alt+5</b> 或 API 打开日记<br>2. 根据下方设置决定跳转位置<br>💡 配置笔记本ID后将直接使用API，无需弹窗选择')
    diaryConfigDiv.appendChild(diaryDesc)

    // 位置选择配置
    const diaryPositionContainer = document.createElement('div')
    diaryPositionContainer.style.cssText = 'display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 12px; background: rgba(66, 133, 244, 0.08); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.2);'

    const diaryPositionLabel = document.createElement('label')
    diaryPositionLabel.textContent = t('ui.buttonItems.desktop.66', undefined, '📍 打开后位置')
    diaryPositionLabel.style.cssText = 'font-size: 14px; color: var(--b3-theme-primary); font-weight: 600; display: flex; align-items: center; gap: 6px;'
    diaryPositionContainer.appendChild(diaryPositionLabel)

    const diaryPositionOptions = document.createElement('div')
    diaryPositionOptions.style.cssText = 'display: flex; flex-direction: column; gap: 12px;'

    const currentPosition = button.diaryPosition || 'bottom'

    // 顶部选项
    const diaryTopRadioContainer = document.createElement('label')
    diaryTopRadioContainer.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
    diaryTopRadioContainer.addEventListener('mouseenter', () => { diaryTopRadioContainer.style.background = 'rgba(66, 133, 244, 0.08)' })
    diaryTopRadioContainer.addEventListener('mouseleave', () => { diaryTopRadioContainer.style.background = 'transparent' })
    const diaryTopRadio = document.createElement('input')
    diaryTopRadio.type = 'radio'
    diaryTopRadio.name = `diary-position-${button.id}`  // 使用按钮ID确保唯一性
    diaryTopRadio.value = 'top'
    diaryTopRadio.checked = currentPosition === 'top'
    diaryTopRadio.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
    diaryTopRadio.addEventListener('change', () => {
      if (diaryTopRadio.checked) {
        button.diaryPosition = 'top'
      }
    })
    diaryTopRadioContainer.appendChild(diaryTopRadio)
    diaryTopRadioContainer.appendChild(document.createTextNode(t('ui.buttonItems.desktop.diaryTop', undefined, '⬆️ 日记顶部')))
    diaryPositionOptions.appendChild(diaryTopRadioContainer)

    // 底部选项
    const diaryBottomRadioContainer = document.createElement('label')
    diaryBottomRadioContainer.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
    diaryBottomRadioContainer.addEventListener('mouseenter', () => { diaryBottomRadioContainer.style.background = 'rgba(66, 133, 244, 0.08)' })
    diaryBottomRadioContainer.addEventListener('mouseleave', () => { diaryBottomRadioContainer.style.background = 'transparent' })
    const diaryBottomRadio = document.createElement('input')
    diaryBottomRadio.type = 'radio'
    diaryBottomRadio.name = `diary-position-${button.id}`  // 使用按钮ID确保唯一性
    diaryBottomRadio.value = 'bottom'
    diaryBottomRadio.checked = currentPosition === 'bottom'
    diaryBottomRadio.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
    diaryBottomRadio.addEventListener('change', () => {
      if (diaryBottomRadio.checked) {
        button.diaryPosition = 'bottom'
      }
    })
    diaryBottomRadioContainer.appendChild(diaryBottomRadio)
    diaryBottomRadioContainer.appendChild(document.createTextNode(t('ui.buttonItems.desktop.diaryBottom', undefined, '⬇️ 日记底部')))
    diaryPositionOptions.appendChild(diaryBottomRadioContainer)

    diaryPositionContainer.appendChild(diaryPositionOptions)

    // 保存单选按钮引用，用于刷新状态
    ;(diaryPositionOptions as any).diaryTopRadio = diaryTopRadio
    ;(diaryPositionOptions as any).diaryBottomRadio = diaryBottomRadio

    diaryConfigDiv.appendChild(diaryPositionContainer)

    // 笔记本ID配置
    const diaryNotebookIdContainer = document.createElement('div')
    diaryNotebookIdContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

    const diaryNotebookIdLabel = document.createElement('label')
    diaryNotebookIdLabel.textContent = t('ui.buttonItems.desktop.67', undefined, '📚 笔记本ID（可选）')
    diaryNotebookIdLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
    diaryNotebookIdContainer.appendChild(diaryNotebookIdLabel)

    const diaryNotebookIdInput = document.createElement('input')
    diaryNotebookIdInput.type = 'text'
    diaryNotebookIdInput.className = 'b3-text-field'
    diaryNotebookIdInput.value = button.diaryNotebookId || ''
    diaryNotebookIdInput.placeholder = t('ui.buttonItems.desktop.68', undefined, '留空则使用 Alt+5 快捷键，如：20250101000000-aaaaaa')
    diaryNotebookIdInput.style.cssText = 'font-size: 13px;'
    diaryNotebookIdInput.addEventListener('input', () => {
      button.diaryNotebookId = diaryNotebookIdInput.value
    })
    diaryNotebookIdContainer.appendChild(diaryNotebookIdInput)

    const diaryNotebookIdHint = document.createElement('div')
    diaryNotebookIdHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
    diaryNotebookIdHint.textContent = t('ui.buttonItems.desktop.69', undefined, '💡 填写后将直接调用API创建日记，不会弹出选择框')
    diaryNotebookIdContainer.appendChild(diaryNotebookIdHint)

    diaryConfigDiv.appendChild(diaryNotebookIdContainer)

    // 等待时间配置（移动端）
    const waitTimeContainer = document.createElement('div')
    waitTimeContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

    const waitTimeLabel = document.createElement('label')
    waitTimeLabel.textContent = t('ui.buttonItems.desktop.70', undefined, '⏱ 移动端等待时间（毫秒）')
    waitTimeLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
    waitTimeContainer.appendChild(waitTimeLabel)

    const waitTimeInput = document.createElement('input')
    waitTimeInput.type = 'number'
    waitTimeInput.className = 'b3-text-field'
    waitTimeInput.value = String(button.diaryWaitTime || 1000)
    waitTimeInput.placeholder = t('ui.buttonItems.desktop.71', undefined, '默认 1000')
    waitTimeInput.style.cssText = 'font-size: 13px;'
    waitTimeInput.addEventListener('input', () => {
      button.diaryWaitTime = parseInt(waitTimeInput.value) || 1000
    })
    waitTimeContainer.appendChild(waitTimeInput)

    const waitTimeHint = document.createElement('div')
    waitTimeHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
    waitTimeHint.textContent = t('ui.buttonItems.desktop.72', undefined, '💡 移动端加载日记较慢时可增加此值，范围 100-10000ms')
    waitTimeContainer.appendChild(waitTimeHint)

    diaryConfigDiv.appendChild(waitTimeContainer)

    authorToolField.appendChild(diaryConfigDiv)

    // 叶归LifeLog适配配置区
    const lifeLogConfigDiv = document.createElement('div')
    lifeLogConfigDiv.id = 'life-log-config'
    lifeLogConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'
    
    // 笔记本ID输入
    const notebookIdLabel = document.createElement('label')
    notebookIdLabel.textContent = t('ui.buttonItems.desktop.73', undefined, '📚 笔记本ID')
    notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    lifeLogConfigDiv.appendChild(notebookIdLabel)
    
    const notebookIdInput = document.createElement('input')
    notebookIdInput.type = 'text'
    notebookIdInput.className = 'b3-text-field'
    notebookIdInput.placeholder = t('ui.buttonItems.desktop.74', undefined, '请输入笔记本ID，如：20250101000000-aaaaaa')
    notebookIdInput.value = button.lifeLogNotebookId || ''
    notebookIdInput.style.cssText = 'font-size: 13px;'
    notebookIdInput.onchange = () => { button.lifeLogNotebookId = notebookIdInput.value }
    lifeLogConfigDiv.appendChild(notebookIdInput)
    
    const notebookIdHint = document.createElement('div')
    notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    notebookIdHint.textContent = t('ui.buttonItems.desktop.75', undefined, '💡 指定内容将要追加到的笔记本ID，不能为空')
    lifeLogConfigDiv.appendChild(notebookIdHint)
    
    // 分类选项输入
    const categoriesLabel = document.createElement('label')
    categoriesLabel.textContent = t('ui.buttonItems.desktop.76', undefined, '📝 分类选项（每行一个）')
    categoriesLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(categoriesLabel)

    const categoriesTextarea = document.createElement('textarea')
    categoriesTextarea.className = 'b3-text-field'
    categoriesTextarea.value = button.lifeLogCategories?.join('\n') || '学习\n工作\n生活'
    categoriesTextarea.placeholder = t('ui.buttonItems.desktop.77', undefined, '每行输入一个分类，例如：\n学习\n工作\n生活')
    categoriesTextarea.rows = 4
    categoriesTextarea.style.cssText = 'font-size: 13px; resize: vertical; min-height: 100px;'
    categoriesTextarea.onchange = () => { 
      button.lifeLogCategories = categoriesTextarea.value.split('\n').map(cat => cat.trim()).filter(cat => cat)
    }
    lifeLogConfigDiv.appendChild(categoriesTextarea)

    const categoriesHint = document.createElement('div')
    categoriesHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    categoriesHint.textContent = t('ui.buttonItems.desktop.78', undefined, '💡 每行输入一个分类选项，点击按钮后会弹出选择对话框')
    lifeLogConfigDiv.appendChild(categoriesHint)

    // 分类按钮字体大小
    const fontSizeLabel = document.createElement('label')
    fontSizeLabel.textContent = t('ui.buttonItems.desktop.79', undefined, '🔤 分类按钮字体大小（px）')
    fontSizeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(fontSizeLabel)

    const fontSizeInput = document.createElement('input')
    fontSizeInput.type = 'number'
    fontSizeInput.className = 'b3-text-field'
    fontSizeInput.min = '8'
    fontSizeInput.max = '24'
    fontSizeInput.value = String(button.lifeLogCatFontSize ?? 14)
    fontSizeInput.style.cssText = 'font-size: 13px; width: 80px;'
    fontSizeInput.onchange = () => { button.lifeLogCatFontSize = Number(fontSizeInput.value) || 14 }
    lifeLogConfigDiv.appendChild(fontSizeInput)

    // 分类按钮内边距
    const paddingLabel = document.createElement('label')
    paddingLabel.textContent = t('ui.buttonItems.desktop.80', undefined, '📐 分类按钮上下边距（px）')
    paddingLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(paddingLabel)

    const paddingInput = document.createElement('input')
    paddingInput.type = 'number'
    paddingInput.className = 'b3-text-field'
    paddingInput.min = '2'
    paddingInput.max = '20'
    paddingInput.value = String(button.lifeLogCatPadding ?? 8)
    paddingInput.style.cssText = 'font-size: 13px; width: 80px;'
    paddingInput.onchange = () => { button.lifeLogCatPadding = Number(paddingInput.value) || 8 }
    lifeLogConfigDiv.appendChild(paddingInput)

    // 分类按钮左右边距
    const hPaddingLabel = document.createElement('label')
    hPaddingLabel.textContent = t('ui.buttonItems.desktop.81', undefined, '↔️ 分类按钮左右边距（px）')
    hPaddingLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(hPaddingLabel)

    const hPaddingInput = document.createElement('input')
    hPaddingInput.type = 'number'
    hPaddingInput.className = 'b3-text-field'
    hPaddingInput.min = '2'
    hPaddingInput.max = '32'
    hPaddingInput.value = String(button.lifeLogCatHPadding ?? 4)
    hPaddingInput.style.cssText = 'font-size: 13px; width: 80px;'
    hPaddingInput.onchange = () => { button.lifeLogCatHPadding = Number(hPaddingInput.value) || 4 }
    lifeLogConfigDiv.appendChild(hPaddingInput)

    // 输入框字体大小
    const inputFontSizeLabel = document.createElement('label')
    inputFontSizeLabel.textContent = t('ui.buttonItems.desktop.82', undefined, '📝 输入框字体大小（px）')
    inputFontSizeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(inputFontSizeLabel)

    const inputFontSizeInput = document.createElement('input')
    inputFontSizeInput.type = 'number'
    inputFontSizeInput.className = 'b3-text-field'
    inputFontSizeInput.min = '10'
    inputFontSizeInput.max = '24'
    inputFontSizeInput.value = String(button.lifeLogInputFontSize ?? 14)
    inputFontSizeInput.style.cssText = 'font-size: 13px; width: 80px;'
    inputFontSizeInput.onchange = () => { button.lifeLogInputFontSize = Number(inputFontSizeInput.value) || 14 }
    lifeLogConfigDiv.appendChild(inputFontSizeInput)

    // 全局快捷键开关（独立卡片式，突出显示）
    const globalCaptureCard = document.createElement('div')
    globalCaptureCard.style.cssText = 'margin-top: 12px; padding: 12px; border: 1.5px solid var(--b3-theme-primary); border-radius: 10px; background: var(--b3-theme-primary-lightest, rgba(0,122,255,0.04));'
    const globalCaptureLabel = document.createElement('label')
    globalCaptureLabel.style.cssText = 'display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; cursor: pointer; color: var(--b3-theme-on-background);'
    const globalCaptureCheckbox = document.createElement('input')
    globalCaptureCheckbox.type = 'checkbox'
    globalCaptureCheckbox.checked = button.lifelogGlobalCaptureEnabled === true
    globalCaptureCheckbox.onchange = () => { button.lifelogGlobalCaptureEnabled = globalCaptureCheckbox.checked }
    globalCaptureLabel.appendChild(globalCaptureCheckbox)
    globalCaptureLabel.appendChild(document.createTextNode(t('ui.buttonItems.desktop.globalShortcut', undefined, '⌨️ 启用全局快捷键 Alt Shift L')))
    globalCaptureCard.appendChild(globalCaptureLabel)
    const captureHint = document.createElement('div')
    captureHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); margin-top: 6px; margin-left: 26px;'
    captureHint.textContent = t('ui.buttonItems.desktop.83', undefined, '开启后，在任何界面按 Alt Shift L 即可呼出 LifeLog 对话框。如需修改快捷键，请在电脑端快捷键配置（Keymap）中搜索「叶归LifeLog」。弹窗内快捷键：Shift+方向键 选分类，Shift+Enter 发送，Esc 关闭')
    globalCaptureCard.appendChild(captureHint)
    lifeLogConfigDiv.appendChild(globalCaptureCard)

    authorToolField.appendChild(lifeLogConfigDiv)

    // 弹窗框模板选择配置区
    const popupSelectConfigDiv = document.createElement('div')
    popupSelectConfigDiv.id = 'popup-select-config'
    popupSelectConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const popupSelectTitle = document.createElement('label')
    popupSelectTitle.textContent = t('ui.buttonItems.desktop.84', undefined, '📋 模板列表')
    popupSelectTitle.style.cssText = 'font-size: 13px; font-weight: 500;'
    popupSelectConfigDiv.appendChild(popupSelectTitle)

    const popupSelectHint = document.createElement('div')
    popupSelectHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    popupSelectHint.textContent = t('ui.buttonItems.desktop.85', undefined, '💡 左边填模板名称（显示在弹窗上），右边填插入的模板内容')
    popupSelectConfigDiv.appendChild(popupSelectHint)

    const popupSelectRowsContainer = document.createElement('div')
    popupSelectRowsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
    popupSelectConfigDiv.appendChild(popupSelectRowsContainer)

    // 初始化模板数据
    if (!button.popupSelectTemplates || button.popupSelectTemplates.length === 0) {
      button.popupSelectTemplates = [
        { name: '', content: '' },
        { name: '', content: '' },
        { name: '', content: '' }
      ]
    }

    const renderPopupSelectRows = () => {
      popupSelectRowsContainer.innerHTML = ''
      button.popupSelectTemplates!.forEach((tpl, idx) => {
        const row = document.createElement('div')
        row.style.cssText = 'display: flex; align-items: center; gap: 6px;'

        const nameInput = document.createElement('input')
        nameInput.type = 'text'
        nameInput.className = 'b3-text-field'
        nameInput.placeholder = t('ui.buttonItems.desktop.86', undefined, '模板名称')
        nameInput.value = tpl.name
        nameInput.style.cssText = 'font-size: 13px; flex: 1; min-width: 0;'
        nameInput.onchange = () => { button.popupSelectTemplates![idx].name = nameInput.value }

        const contentInput = document.createElement('input')
        contentInput.type = 'text'
        contentInput.className = 'b3-text-field'
        contentInput.placeholder = t('ui.buttonItems.desktop.87', undefined, '模板内容')
        contentInput.value = tpl.content
        contentInput.style.cssText = 'font-size: 13px; flex: 2; min-width: 0;'
        contentInput.onchange = () => { button.popupSelectTemplates![idx].content = contentInput.value }

        const deleteBtn = document.createElement('button')
        deleteBtn.textContent = '✕'
        deleteBtn.style.cssText = 'padding: 4px 8px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 12px; flex-shrink: 0;'
        deleteBtn.onclick = () => {
          if (button.popupSelectTemplates!.length > 1) {
            button.popupSelectTemplates!.splice(idx, 1)
            renderPopupSelectRows()
          }
        }

        row.appendChild(nameInput)
        row.appendChild(contentInput)
        row.appendChild(deleteBtn)
        popupSelectRowsContainer.appendChild(row)
      })
    }
    renderPopupSelectRows()

    const addRowBtn = document.createElement('button')
    addRowBtn.textContent = t('ui.buttonItems.desktop.88', undefined, '+ 添加模板')
    addRowBtn.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
    addRowBtn.onclick = () => {
      button.popupSelectTemplates!.push({ name: '', content: '' })
      renderPopupSelectRows()
    }
    popupSelectConfigDiv.appendChild(addRowBtn)

    authorToolField.appendChild(popupSelectConfigDiv)

    // 连续点击自定义按钮配置区
    const buttonSequenceConfigDiv = document.createElement('div')
    buttonSequenceConfigDiv.id = 'button-sequence-config'
    buttonSequenceConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const buttonSequenceTitle = document.createElement('label')
    buttonSequenceTitle.textContent = t('ui.buttonItems.desktop.89', undefined, '🔗 按钮序列')
    buttonSequenceTitle.style.cssText = 'font-size: 13px; font-weight: 500;'
    buttonSequenceConfigDiv.appendChild(buttonSequenceTitle)

    const buttonSequenceHint = document.createElement('div')
    buttonSequenceHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    buttonSequenceHint.textContent = t('ui.buttonItems.desktop.90', undefined, '💡 左边选择要点击的按钮，右边填点击后等待的间隔时间（毫秒）')
    buttonSequenceConfigDiv.appendChild(buttonSequenceHint)

    const buttonSequenceRowsContainer = document.createElement('div')
    buttonSequenceRowsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
    buttonSequenceConfigDiv.appendChild(buttonSequenceRowsContainer)

    // 初始化按钮序列数据
    if (!button.buttonSequenceSteps || button.buttonSequenceSteps.length === 0) {
      button.buttonSequenceSteps = [
        { buttonId: '', buttonName: '', delayMs: 200 },
        { buttonId: '', buttonName: '', delayMs: 200 },
        { buttonId: '', buttonName: '', delayMs: 200 }
      ]
    }
    // 兼容性处理：为旧数据添加 buttonId 字段
    button.buttonSequenceSteps.forEach(step => {
      if (!step.buttonId) {
        // 根据 buttonName 查找对应的 buttonId
        const matchedBtn = context.buttonConfigs.find(b => b.name === step.buttonName)
        step.buttonId = matchedBtn ? matchedBtn.id : ''
      }
    })

    // 获取可选择的按钮列表（排除当前按钮自己和扩展工具栏按钮，按 sort 排序）
    const getAvailableButtons = () => {
      return context.buttonConfigs
        .filter(btn => btn.id !== button.id && btn.id !== 'overflow-button-mobile' && btn.id !== 'overflow-button-desktop')
        .sort((a, b) => a.sort - b.sort)
    }

    const renderButtonSequenceRows = () => {
      buttonSequenceRowsContainer.innerHTML = ''
      const availableButtons = getAvailableButtons()
      
      button.buttonSequenceSteps!.forEach((step, idx) => {
        const row = document.createElement('div')
        row.style.cssText = 'display: flex; align-items: center; gap: 6px;'

        // 改为下拉选择框
        const nameSelect = document.createElement('select')
        nameSelect.className = 'b3-select'
        nameSelect.style.cssText = 'max-width: 100%; min-width: 0; flex: 1;' // 添加样式防止超出容器
        
        // 使用 DOM 方式构建选项（避免 HTML 转义问题）
        const defaultOption = document.createElement('option')
        defaultOption.value = ''
        defaultOption.textContent = t('ui.buttonItems.desktop.91', undefined, '-- 请选择按钮 --')
        nameSelect.appendChild(defaultOption)

        availableButtons.forEach((btn) => {
          const option = document.createElement('option')
          option.value = btn.id  // 使用按钮ID作为value，避免名称重复问题
          
          // 根据图标类型显示不同的占位符
          let iconDisplay = btn.icon
          if (btn.icon.startsWith('icon')) {
            // 思源内置图标
            iconDisplay = '⭐'
          } else if (/\.(png|jpg|jpeg|gif|svg)$/i.test(btn.icon)) {
            // 图片图标（包括阿里图标等本地图标）
            iconDisplay = '🖼️'  // 使用图片图标表示
          }
          
          option.textContent = `${iconDisplay} ${getButtonDisplayName(btn)}`
          // 通过ID匹配当前选中的按钮（使用 buttonId 而不是 buttonName）
          if (step.buttonId === btn.id) {
            option.selected = true
          }
          nameSelect.appendChild(option)
        })

        nameSelect.onchange = () => {
          // 根据选中的ID找到对应的按钮名称
          const selectedBtn = availableButtons.find(b => b.id === nameSelect.value)
          if (selectedBtn) {
            button.buttonSequenceSteps![idx].buttonId = selectedBtn.id
            button.buttonSequenceSteps![idx].buttonName = selectedBtn.name
          }
        }

        const delayInput = document.createElement('input')
        delayInput.type = 'number'
        delayInput.className = 'b3-text-field'
        delayInput.placeholder = t('ui.buttonItems.desktop.92', undefined, '间隔(ms)')
        delayInput.value = String(step.delayMs || 200)
        delayInput.style.cssText = 'font-size: 13px; flex: 1; min-width: 60px; max-width: 100%;' // 添加样式防止超出容器
        delayInput.onchange = () => { button.buttonSequenceSteps![idx].delayMs = parseInt(delayInput.value) || 200 }

        const deleteBtn = document.createElement('button')
        deleteBtn.textContent = '✕'
        deleteBtn.style.cssText = 'padding: 4px 8px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 12px; flex-shrink: 0;'
        deleteBtn.onclick = () => {
          if (button.buttonSequenceSteps!.length > 1) {
            button.buttonSequenceSteps!.splice(idx, 1)
            renderButtonSequenceRows()
          }
        }

        row.appendChild(nameSelect)
        row.appendChild(delayInput)
        row.appendChild(deleteBtn)
        buttonSequenceRowsContainer.appendChild(row)
      })
    }
    renderButtonSequenceRows()

    const addSequenceRowBtn = document.createElement('button')
    addSequenceRowBtn.textContent = t('ui.buttonItems.desktop.93', undefined, '+ 添加步骤')
    addSequenceRowBtn.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
    addSequenceRowBtn.onclick = () => {
      button.buttonSequenceSteps!.push({ buttonId: '', buttonName: '', delayMs: 200 })
      renderButtonSequenceRows()
    }
    buttonSequenceConfigDiv.appendChild(addSequenceRowBtn)

    authorToolField.appendChild(buttonSequenceConfigDiv)

    // 滚动文档配置区
    const scrollDocConfigDiv = document.createElement('div')
    scrollDocConfigDiv.id = 'scroll-doc-config'
    scrollDocConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const scrollDocTitle = document.createElement('label')
    scrollDocTitle.textContent = t('ui.buttonItems.desktop.94', undefined, '📜 滚动方向')
    scrollDocTitle.style.cssText = 'font-size: 13px; font-weight: 500;'
    scrollDocConfigDiv.appendChild(scrollDocTitle)

    // 单选按钮组
    const radioContainer = document.createElement('div')
    radioContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

    const currentDirection = button.scrollDirection || 'top'

    // 滚动到顶部选项
    const topRadioWrapper = document.createElement('label')
    topRadioWrapper.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;'
    const topRadio = document.createElement('input')
    topRadio.type = 'radio'
    topRadio.name = `scroll-direction-${button.id}`
    topRadio.value = 'top'
    topRadio.checked = currentDirection === 'top'
    topRadio.onchange = () => { button.scrollDirection = 'top' }
    topRadioWrapper.appendChild(topRadio)
    topRadioWrapper.appendChild(document.createTextNode(t('ui.buttonItems.desktop.scrollTop', undefined, '滚动文档顶部')))
    radioContainer.appendChild(topRadioWrapper)

    // 滚动到底部选项
    const bottomRadioWrapper = document.createElement('label')
    bottomRadioWrapper.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;'
    const bottomRadio = document.createElement('input')
    bottomRadio.type = 'radio'
    bottomRadio.name = `scroll-direction-${button.id}`
    bottomRadio.value = 'bottom'
    bottomRadio.checked = currentDirection === 'bottom'
    bottomRadio.onchange = () => { button.scrollDirection = 'bottom' }
    bottomRadioWrapper.appendChild(bottomRadio)
    bottomRadioWrapper.appendChild(document.createTextNode(t('ui.buttonItems.desktop.scrollBottom', undefined, '滚动文档底部')))
    radioContainer.appendChild(bottomRadioWrapper)

    scrollDocConfigDiv.appendChild(radioContainer)
    authorToolField.appendChild(scrollDocConfigDiv)

    // 图片快捷导入配置区
    const img1UploadConfigDiv = document.createElement('div')
    img1UploadConfigDiv.id = 'image-upload-config'
    img1UploadConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    // 功能说明
    const img1Desc = document.createElement('div')
    img1Desc.innerHTML = `
      <div style="font-size: 12px; color: #60a5fa; margin-bottom: 8px;">
        ${t('ui.buttonItems.desktop.imageHelp', undefined, '📸 <strong>使用说明：</strong>选择本地图片后自动上传并插入到今日日记底部')}
      </div>
      <div style="font-size: 11px; color: var(--b3-theme-on-surface-light); background: var(--b3-theme-surface-light); padding: 6px 10px; border-radius: 6px; margin-bottom: 10px; line-height: 1.5;">
        ${t('ui.buttonItems.desktop.imagePopupHelp', undefined, '💡 <strong>记事弹窗插入：</strong>若在「一键记事」中开启<strong>思源块编辑模式</strong>，点击图片按钮会直接插入到弹窗编辑器光标位置（支持多选、连续插入），不再追加到日记。开启下方「无光标时先弹窗输入内容再选图」开关后，在弹窗内点击图片按钮会直接使用当前输入内容作为模板内容，选图后按模板写入日记底部。')}
      </div>
    `
    img1UploadConfigDiv.appendChild(img1Desc)

    // 笔记本ID
    const img1NotebookRow = document.createElement('div')
    img1NotebookRow.style.cssText = 'display: flex; align-items: center; gap: 8px;'

    const img1NotebookLabel = document.createElement('label')
    img1NotebookLabel.innerHTML = t('ui.buttonItems.desktop.95', undefined, '📓 <strong>日记笔记本ID</strong>')
    img1NotebookLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-background); min-width: 120px; flex-shrink: 0;'

    const img1NotebookInput = document.createElement('input')
    img1NotebookInput.className = 'b3-text-field'
    img1NotebookInput.type = 'text'
    img1NotebookInput.value = button.imageUploadNotebookId || ''
    img1NotebookInput.placeholder = t('ui.buttonItems.desktop.96', undefined, '输入日记所在笔记本ID')
    img1NotebookInput.style.cssText = 'width: 100%; font-size: 14px; padding: 6px 8px;'
    img1NotebookInput.onchange = () => { button.imageUploadNotebookId = img1NotebookInput.value }

    img1NotebookRow.appendChild(img1NotebookLabel)
    img1NotebookRow.appendChild(img1NotebookInput)
    img1UploadConfigDiv.appendChild(img1NotebookRow)

    // 无光标时弹窗输入 + 模板设置
    img1UploadConfigDiv.appendChild(createImagePromptConfigField(button))

    authorToolField.appendChild(img1UploadConfigDiv)

    // 数据库块ID
    const dbBlockIdLabel = document.createElement('label')
    dbBlockIdLabel.textContent = t('ui.buttonItems.desktop.97', undefined, '数据库块ID')
    dbBlockIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(dbBlockIdLabel)

    const dbBlockIdInput = document.createElement('input')
    dbBlockIdInput.type = 'text'
    dbBlockIdInput.className = 'b3-text-field'
    dbBlockIdInput.placeholder = t('ui.buttonItems.desktop.98', undefined, '如: 20251215234003-j3i7wjc')
    dbBlockIdInput.value = button.dbBlockId || ''
    dbBlockIdInput.style.cssText = 'font-size: 13px;'
    dbBlockIdInput.onchange = () => { button.dbBlockId = dbBlockIdInput.value }
    dbConfigDiv.appendChild(dbBlockIdInput)

    // 数据库ID（可选）
    const dbIdLabel = document.createElement('label')
    dbIdLabel.textContent = t('ui.buttonItems.desktop.99', undefined, '数据库ID（可选，留空则从块ID获取）')
    dbIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(dbIdLabel)

    const dbIdInput = document.createElement('input')
    dbIdInput.type = 'text'
    dbIdInput.className = 'b3-text-field'
    dbIdInput.placeholder = t('ui.buttonItems.desktop.100', undefined, '如: 20251215234003-4kzcfp3')
    dbIdInput.value = button.dbId || ''
    dbIdInput.style.cssText = 'font-size: 13px;'
    dbIdInput.onchange = () => { button.dbId = dbIdInput.value }
    dbConfigDiv.appendChild(dbIdInput)

    // 视图名称
    const viewNameLabel = document.createElement('label')
    viewNameLabel.textContent = t('ui.buttonItems.desktop.101', undefined, '视图名称')
    viewNameLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(viewNameLabel)

    const viewNameInput = document.createElement('input')
    viewNameInput.type = 'text'
    viewNameInput.className = 'b3-text-field'
    viewNameInput.placeholder = t('ui.buttonItems.desktop.102', undefined, '如: 今日DO表格')
    viewNameInput.value = button.viewName || ''
    viewNameInput.style.cssText = 'font-size: 13px;'
    viewNameInput.onchange = () => { button.viewName = viewNameInput.value }
    dbConfigDiv.appendChild(viewNameInput)

    // 主键列
    const primaryKeyLabel = document.createElement('label')
    primaryKeyLabel.textContent = t('ui.buttonItems.desktop.103', undefined, '主键列名称（用于点击跳转）')
    primaryKeyLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(primaryKeyLabel)

    const primaryKeyInput = document.createElement('input')
    primaryKeyInput.type = 'text'
    primaryKeyInput.className = 'b3-text-field'
    primaryKeyInput.placeholder = t('ui.buttonItems.desktop.104', undefined, '如: DO')
    primaryKeyInput.value = button.primaryKeyColumn || 'DO'
    primaryKeyInput.style.cssText = 'font-size: 13px;'
    primaryKeyInput.onchange = () => { button.primaryKeyColumn = primaryKeyInput.value }
    dbConfigDiv.appendChild(primaryKeyInput)

    // 起始时间
    const startTimeLabel = document.createElement('label')
    startTimeLabel.textContent = t('ui.buttonItems.desktop.105', undefined, '起始时间（now 或 HH:MM）')
    startTimeLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(startTimeLabel)

    const startTimeInput = document.createElement('input')
    startTimeInput.type = 'text'
    startTimeInput.className = 'b3-text-field'
    startTimeInput.placeholder = t('ui.buttonItems.desktop.106', undefined, '如: now 或 09:00')
    startTimeInput.value = button.startTimeStr || 'now'
    startTimeInput.style.cssText = 'font-size: 13px;'
    startTimeInput.onchange = () => { button.startTimeStr = startTimeInput.value }
    dbConfigDiv.appendChild(startTimeInput)

    // 行间额外分钟
    const extraMinutesLabel = document.createElement('label')
    extraMinutesLabel.textContent = t('ui.buttonItems.desktop.107', undefined, '行间额外分钟数（第一行不加）')
    extraMinutesLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(extraMinutesLabel)

    const extraMinutesInput = document.createElement('input')
    extraMinutesInput.type = 'number'
    extraMinutesInput.className = 'b3-text-field'
    extraMinutesInput.placeholder = t('ui.buttonItems.desktop.108', undefined, '如: 20')
    extraMinutesInput.value = (button.extraMinutes ?? 20).toString()
    extraMinutesInput.style.cssText = 'font-size: 13px;'
    extraMinutesInput.onchange = () => { button.extraMinutes = parseInt(extraMinutesInput.value) || 20 }
    dbConfigDiv.appendChild(extraMinutesInput)

    // 最大显示行数
    const maxRowsLabel = document.createElement('label')
    maxRowsLabel.textContent = t('ui.buttonItems.desktop.109', undefined, '最大显示行数')
    maxRowsLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(maxRowsLabel)

    const maxRowsInput = document.createElement('input')
    maxRowsInput.type = 'number'
    maxRowsInput.className = 'b3-text-field'
    maxRowsInput.placeholder = t('ui.buttonItems.desktop.110', undefined, '如: 5')
    maxRowsInput.value = (button.maxRows ?? 5).toString()
    maxRowsInput.style.cssText = 'font-size: 13px;'
    maxRowsInput.onchange = () => { button.maxRows = parseInt(maxRowsInput.value) || 5 }
    dbConfigDiv.appendChild(maxRowsInput)

    // 显示模式
    const displayModeLabel = document.createElement('label')
    displayModeLabel.textContent = t('ui.buttonItems.desktop.111', undefined, '显示模式')
    displayModeLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(displayModeLabel)

    const displayModeSelect = document.createElement('select')
    displayModeSelect.className = 'b3-text-field'
    displayModeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
    const currentDisplayMode = button.dbDisplayMode || 'cards'
    displayModeSelect.innerHTML = `
      <option value="cards" ${currentDisplayMode === 'cards' ? 'selected' : ''}>${t('ui.buttonItems.desktop.cardsMode', undefined, '卡片模式')}</option>
      <option value="table" ${currentDisplayMode === 'table' ? 'selected' : ''}>${t('ui.buttonItems.desktop.tableMode', undefined, '表格模式')}</option>
    `
    displayModeSelect.onchange = () => { button.dbDisplayMode = displayModeSelect.value as 'cards' | 'table' }
    dbConfigDiv.appendChild(displayModeSelect)

    // 要显示的列名（逗号分隔）
    const showColumnsLabel = document.createElement('label')
    showColumnsLabel.textContent = t('ui.buttonItems.desktop.112', undefined, '要显示的列名（逗号分隔）')
    showColumnsLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(showColumnsLabel)

    const showColumnsInput = document.createElement('input')
    showColumnsInput.type = 'text'
    showColumnsInput.className = 'b3-text-field'
    showColumnsInput.placeholder = t('ui.buttonItems.desktop.113', undefined, '如: DO,预计分钟,时间段')
    showColumnsInput.value = (button.showColumns || []).join(',')
    showColumnsInput.style.cssText = 'font-size: 13px;'
    showColumnsInput.onchange = () => {
      button.showColumns = showColumnsInput.value.split(',').map(s => s.trim()).filter(s => s)
    }
    dbConfigDiv.appendChild(showColumnsInput)

    // 时间段列名
    const timeRangeColLabel = document.createElement('label')
    timeRangeColLabel.textContent = t('ui.buttonItems.desktop.114', undefined, '时间段列名')
    timeRangeColLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(timeRangeColLabel)

    const timeRangeColInput = document.createElement('input')
    timeRangeColInput.type = 'text'
    timeRangeColInput.className = 'b3-text-field'
    timeRangeColInput.placeholder = t('ui.buttonItems.desktop.115', undefined, '如: 时间段')
    timeRangeColInput.value = button.timeRangeColumnName || '时间段'
    timeRangeColInput.style.cssText = 'font-size: 13px;'
    timeRangeColInput.onchange = () => { button.timeRangeColumnName = timeRangeColInput.value }
    dbConfigDiv.appendChild(timeRangeColInput)

	    authorToolField.appendChild(dbConfigDiv)

	    // 折叠样式选择（⑨⑩ 共用）
	    const collapseStyleConfigDiv = document.createElement('div')
	    collapseStyleConfigDiv.id = 'collapse-style-config-desktop'
	    collapseStyleConfigDiv.style.cssText = 'display: none; flex-direction: column; gap: 6px; margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

	    const collapseStyleLabel = document.createElement('label')
	    collapseStyleLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-bottom: 4px;'
	    collapseStyleLabel.textContent = t('ui.buttonItems.desktop.116', undefined, '折叠样式')
	    collapseStyleConfigDiv.appendChild(collapseStyleLabel)

	    const currentCollapseStyle = button.collapseStyle || 'preview'
	    const collapseStyleItems = [
	      { value: 'preview', label: t('ui.buttonItems.desktop.117', undefined, '方案一：收起显示项目预览') },
	      { value: 'minimal', label: t('ui.buttonItems.desktop.118', undefined, '方案二：收起仅显示展开手柄') },
	    ]

	    collapseStyleItems.forEach(item => {
	      const radioWrap = document.createElement('label')
	      radioWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; padding: 4px 0;'

	      const radio = document.createElement('input')
	      radio.type = 'radio'
	      radio.name = 'collapse-style-desktop-' + button.id
	      radio.value = item.value
	      radio.checked = currentCollapseStyle === item.value
	      radio.style.cssText = 'cursor: pointer; accent-color: var(--b3-theme-primary);'
	      radio.addEventListener('change', () => {
	        if (radio.checked) {
	          button.collapseStyle = item.value as 'preview' | 'minimal'
	          window.dispatchEvent(new CustomEvent('collapse-style-saved'))
	        }
	      })

	      radioWrap.appendChild(radio)
	      radioWrap.appendChild(document.createTextNode(item.label))
	      collapseStyleConfigDiv.appendChild(radioWrap)
	    })

		    authorToolField.appendChild(collapseStyleConfigDiv)

		    // 前一篇/后一篇文档配置区（底部距离 + 滚动隐藏）
		    const docNavConfigDiv = document.createElement('div')
		    docNavConfigDiv.id = 'doc-nav-config-desktop'
		    docNavConfigDiv.style.cssText = 'display: none; flex-direction: column; gap: 8px; margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

		    // 底部距离
		    const docNavDistLabel = document.createElement('div')
		    docNavDistLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavDistLabel.textContent = t('ui.buttonItems.desktop.119', undefined, '距离底部高度')
		    docNavConfigDiv.appendChild(docNavDistLabel)

		    const docNavDistRow = document.createElement('div')
		    docNavDistRow.style.cssText = 'display: flex; align-items: center; gap: 12px;'

		    const docNavDistSlider = document.createElement('input')
		    docNavDistSlider.type = 'range'
		    docNavDistSlider.min = '0'
		    docNavDistSlider.max = '200'
		    docNavDistSlider.step = '1'
		    docNavDistSlider.value = String(button.bottomDistance ?? 80)
		    docNavDistSlider.style.cssText = 'flex: 1; accent-color: var(--b3-theme-primary);'

		    const docNavDistValue = document.createElement('span')
		    docNavDistValue.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface-light); min-width: 40px; text-align: right;'
		    docNavDistValue.textContent = (button.bottomDistance ?? 80) + 'px'

		    docNavDistSlider.addEventListener('input', () => {
		      const val = parseInt(docNavDistSlider.value)
		      button.bottomDistance = val
		      docNavDistValue.textContent = val + 'px'
		      const navBar = document.getElementById('desktop-doc-nav-bar')
		      if (navBar) {
		        // 拖拽过的导航栏用 top 定位，必须先清掉 top，bottom 才会生效
		        navBar.style.top = 'auto'
		        navBar.style.bottom = val + 'px'
		      }
		    })

		    docNavDistRow.appendChild(docNavDistSlider)
		    docNavDistRow.appendChild(docNavDistValue)
		    docNavConfigDiv.appendChild(docNavDistRow)

		    const docNavDistHint = document.createElement('div')
		    docNavDistHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavDistHint.textContent = t('ui.buttonItems.desktop.120', undefined, '💡 调整导航栏距离屏幕底部的距离（0~200px）')
		    docNavConfigDiv.appendChild(docNavDistHint)

		    // 滚动隐藏开关
		    const docNavAutoHideRow = document.createElement('div')
		    docNavAutoHideRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavAutoHideLabel = document.createElement('label')
		    docNavAutoHideLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavAutoHideLabel.textContent = t('ui.buttonItems.desktop.121', undefined, '滚动隐藏/显示')

		    const docNavAutoHideSwitch = document.createElement('input')
		    docNavAutoHideSwitch.type = 'checkbox'
		    docNavAutoHideSwitch.className = 'b3-switch'
		    docNavAutoHideSwitch.checked = button.autoHideOnScroll ?? false

		    docNavAutoHideRow.appendChild(docNavAutoHideLabel)
		    docNavAutoHideRow.appendChild(docNavAutoHideSwitch)

		    const docNavAutoHideHint = document.createElement('div')
		    docNavAutoHideHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavAutoHideHint.textContent = t('ui.buttonItems.desktop.122', undefined, '向上滚动：导航栏消失；向下滚动：导航栏重新出现')

		    docNavAutoHideSwitch.onchange = () => {
		      button.autoHideOnScroll = docNavAutoHideSwitch.checked
		    }

		    docNavConfigDiv.appendChild(docNavAutoHideRow)
		    docNavConfigDiv.appendChild(docNavAutoHideHint)

		    const docNavDraggableRow = document.createElement('div')
		    docNavDraggableRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavDraggableLabel = document.createElement('label')
		    docNavDraggableLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavDraggableLabel.textContent = t('ui.buttonItems.desktop.123a', undefined, '允许鼠标拖拽移动')

		    const docNavDraggableSwitch = document.createElement('input')
		    docNavDraggableSwitch.type = 'checkbox'
		    docNavDraggableSwitch.className = 'b3-switch'
		    docNavDraggableSwitch.checked = button.docNavDraggable ?? true
		    docNavDraggableSwitch.onchange = () => {
		      button.docNavDraggable = docNavDraggableSwitch.checked
		    }

		    docNavDraggableRow.appendChild(docNavDraggableLabel)
		    docNavDraggableRow.appendChild(docNavDraggableSwitch)

		    const docNavDraggableHint = document.createElement('div')
		    docNavDraggableHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavDraggableHint.textContent = t('ui.buttonItems.desktop.123b', undefined, '开启后可用鼠标移动导航栏；关闭后锁定当前位置')

		    docNavConfigDiv.appendChild(docNavDraggableRow)
		    docNavConfigDiv.appendChild(docNavDraggableHint)

		    const docNavReplaceTabRow = document.createElement('div')
		    docNavReplaceTabRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavReplaceTabLabel = document.createElement('label')
		    docNavReplaceTabLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavReplaceTabLabel.textContent = t('ui.buttonItems.desktop.123c', undefined, '替换当前页签')

		    const docNavReplaceTabSwitch = document.createElement('input')
		    docNavReplaceTabSwitch.type = 'checkbox'
		    docNavReplaceTabSwitch.className = 'b3-switch'
		    docNavReplaceTabSwitch.checked = button.docNavReplaceTab ?? false
		    docNavReplaceTabSwitch.onchange = () => {
		      button.docNavReplaceTab = docNavReplaceTabSwitch.checked
		    }

		    docNavReplaceTabRow.appendChild(docNavReplaceTabLabel)
		    docNavReplaceTabRow.appendChild(docNavReplaceTabSwitch)

		    const docNavReplaceTabHint = document.createElement('div')
		    docNavReplaceTabHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavReplaceTabHint.textContent = t('ui.buttonItems.desktop.123d', undefined, '开启后点击上一篇/下一篇时，目标文档替换当前页签；关闭时新开页签（默认）')

		    docNavConfigDiv.appendChild(docNavReplaceTabRow)
		    docNavConfigDiv.appendChild(docNavReplaceTabHint)
		    authorToolField.appendChild(docNavConfigDiv)

		    // 朗读按钮配置区（块菜单入口开关）
		    const ttsConfigDiv = createTtsBlockMenuConfig(button)
		    ttsConfigDiv.id = 'tts-block-menu-config-desktop'
		    ttsConfigDiv.style.cssText += ' margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'
		    authorToolField.appendChild(ttsConfigDiv)

	    // 根据当前选择显示/隐藏配置区
    const updateVisibility = () => {
      const subtype = subtypeSelect.value
      ttsConfigDiv.style.display = subtype === 'tts' ? 'flex' : 'none'
      if (subtype === 'open-doc') {
        docConfigDiv.style.display = 'flex'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'database') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'flex'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'diary' || subtype === 'diary-top' || subtype === 'diary-bottom') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'flex'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
        // 更新日记位置单选按钮状态
        const position = button.diaryPosition || 'bottom'
        if ((diaryPositionOptions as any).diaryTopRadio && (diaryPositionOptions as any).diaryBottomRadio) {
          // 使用 requestAnimationFrame 确保 DOM 更新
          requestAnimationFrame(() => {
            ;(diaryPositionOptions as any).diaryTopRadio.checked = (position === 'top')
            ;(diaryPositionOptions as any).diaryBottomRadio.checked = (position === 'bottom')

            // 强制触发重排
            void (diaryPositionOptions as any).diaryTopRadio.offsetWidth
            void (diaryPositionOptions as any).diaryBottomRadio.offsetWidth
          })
        }
      } else if (subtype === 'life-log') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'flex'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'popup-select') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'flex'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'button-sequence') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'flex'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'scroll-doc') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'flex'
        img1UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'image-upload') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'flex'
		    } else if (subtype === 'mobile-tabs' || subtype === 'mobile-outline' || subtype === 'doc-nav' || subtype === 'slide-comment' || subtype === 'tts' || subtype === 'clear-empty-blocks' || subtype === 'toggle-lock') {
		      docConfigDiv.style.display = 'none'
		      dbConfigDiv.style.display = 'none'
		      diaryConfigDiv.style.display = 'none'
		      lifeLogConfigDiv.style.display = 'none'
		      popupSelectConfigDiv.style.display = 'none'
		      buttonSequenceConfigDiv.style.display = 'none'
		      scrollDocConfigDiv.style.display = 'none'
		      img1UploadConfigDiv.style.display = 'none'
		      collapseStyleConfigDiv.style.display = (subtype === 'mobile-tabs' || subtype === 'mobile-outline') ? 'flex' : 'none'
		      // 前一篇/后一篇：显示底部距离 + 滚动隐藏配置
		      docNavConfigDiv.style.display = subtype === 'doc-nav' ? 'flex' : 'none'
	      // 沉浸阅读模式：显示/隐藏锁定图标自定义
	      const toggleExtras = editForm.querySelector('.toggle-lock-extras') as HTMLElement | null
	      if (toggleExtras) toggleExtras.style.display = (subtype === 'toggle-lock') ? '' : 'none'
	      } else {
        docConfigDiv.style.display = 'flex'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img1UploadConfigDiv.style.display = 'none'
      }
    }
    ;(subtypeSelect as any).refreshForm = updateVisibility
    updateVisibility()

	    editForm.appendChild(authorToolField)
	    // 沉浸阅读模式：额外显示锁定图标选择器（放在 authorToolField 内，与其他配置区一致）
	    const toggleLockExtras = document.createElement('div')
	    toggleLockExtras.className = 'toggle-lock-extras'
	    toggleLockExtras.style.display = 'none'
	    const descTitle = document.createElement('div')
	    descTitle.style.cssText = 'margin-top: 4px; font-size: 12px; font-weight: 600; color: var(--b3-theme-primary); margin-bottom: 6px;'
	    descTitle.textContent = t('ui.buttonItems.desktop.123', undefined, '📋 功能说明')
	    toggleLockExtras.appendChild(descTitle)
	    const descBox = document.createElement('div')
	    descBox.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); background: var(--b3-theme-primary-lightest); border: 1px solid var(--b3-theme-primary-light); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; line-height: 1.6;'
	    descBox.innerHTML = t('ui.buttonItems.desktop.124', undefined, '🔒 <b>锁定文档</b>：防止误编辑，按钮显示锁定图标<br>🔓 <b>再次点击</b>：解锁文档，恢复编辑')
	    toggleLockExtras.appendChild(descBox)
	    toggleLockExtras.appendChild(createDesktopIconField(t('ui.buttonItems.desktop.125', undefined, '🔒锁定图标'), button.lockIcon || '🔒', (v) => {
	      button.lockIcon = v
	    }, context.showIconPicker, button.iconSize))
	    authorToolField.appendChild(toggleLockExtras)
	    // 更新 updateVisibility 使 toggle-lock 状态生效
	    ;(subtypeSelect as any).refreshForm?.()
	  }
	  } // end if (!isOverflowButton)

	  editForm.appendChild(createDesktopIconField(t('ui.buttonItems.desktop.126', undefined, '图标'), button.icon, (v) => {
	    button.icon = v
	    // 更新显示的图标
	    updateIconDisplay(iconSpan, v)
	  }, context.showIconPicker, button.iconSize))
	  editForm.appendChild(createDesktopField(t('ui.buttonItems.desktop.iconSize', undefined, '图标大小'), button.iconSize.toString(), '18', (v) => { button.iconSize = parseInt(v) || 18 }, 'number'))
  editForm.appendChild(createDesktopField(t('ui.buttonItems.desktop.marginRight', undefined, '右边距'), button.marginRight.toString(), '8', (v) => { button.marginRight = parseInt(v) || 8 }, 'number'))
  // 排序显示将移动到设置末尾

  // 右上角提示开关
  const notificationItem = document.createElement('div')
  notificationItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

  const notificationLabel = document.createElement('label')
  notificationLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 120px;'
  notificationLabel.textContent = t('ui.buttonItems.desktop.127', undefined, '右上角提示（默认打开提示）')

  const notificationSwitch = document.createElement('input')
  notificationSwitch.type = 'checkbox'
  notificationSwitch.className = 'b3-switch'
  notificationSwitch.checked = button.showNotification
  notificationSwitch.onchange = () => { button.showNotification = notificationSwitch.checked }

  notificationItem.appendChild(notificationLabel)
  notificationItem.appendChild(notificationSwitch)

  // 开关组容器 - 带边框和淡蓝色背景
  const switchesContainer = document.createElement('div')
  switchesContainer.style.cssText = `
    border: 1px solid var(--b3-border-color);
    border-radius: 6px;
    padding: 10px 12px;
    margin: 8px 0;
    background: rgba(66, 133, 244, 0.08);
  `
  switchesContainer.appendChild(notificationItem)

  // 分隔线
  const divider = document.createElement('div')
  divider.style.cssText = 'height: 1px; background: var(--b3-border-color); margin: 10px 0;'
  switchesContainer.appendChild(divider)

  // 只显示名称开关
  const showNameItem = document.createElement('div')
  showNameItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

  const showNameLabel = document.createElement('label')
  showNameLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 120px;'
  showNameLabel.textContent = t('ui.buttonItems.desktop.128', undefined, '只显示名称')

  const showNameSwitch = document.createElement('input')
  showNameSwitch.type = 'checkbox'
  showNameSwitch.className = 'b3-switch'
  showNameSwitch.checked = button.showName ?? false
  showNameSwitch.onchange = () => { button.showName = showNameSwitch.checked }

  showNameItem.appendChild(showNameLabel)
  showNameItem.appendChild(showNameSwitch)
  switchesContainer.appendChild(showNameItem)

  // 添加提示文字
  const showNameHint = document.createElement('div')
  showNameHint.style.cssText = 'font-size: 10px; color: var(--b3-theme-on-surface-light); margin-top: 6px;'
  showNameHint.textContent = t('ui.buttonItems.desktop.129', undefined, '💡关闭只显示图标；最多显示4个字（大小自适应）')
  switchesContainer.appendChild(showNameHint)
  editForm.appendChild(switchesContainer)

  // 在设置末尾添加排序显示（只读，排除扩展工具栏按钮）
  if (button.id !== 'overflow-button-mobile' && button.id !== 'overflow-button-desktop') {
    // 创建只读的排序显示（美化居中显示）
    const sortDisplayContainer = document.createElement('div')
    sortDisplayContainer.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 12px;
      background: linear-gradient(135deg, rgba(107, 114, 128, 0.15), rgba(156, 163, 175, 0.15));
      border: 1px solid var(--b3-border-color);
      border-radius: 6px;
      margin: 12px 0 0 0;
    `
    
    const sortLabel = document.createElement('label')
    sortLabel.style.cssText = `
      font-size: 13px;
      color: var(--b3-theme-on-surface);
      font-weight: 500;
      text-align: center;
      margin-bottom: 4px;
    `
    sortLabel.textContent = t('ui.buttonItems.desktop.130', undefined, '📊 当前排序位置')
    sortDisplayContainer.appendChild(sortLabel)
    
    const sortValueDisplay = document.createElement('div')
    sortValueDisplay.style.cssText = `
      font-size: 16px;
      font-weight: 600;
      color: var(--b3-theme-primary);
      text-align: center;
      background: var(--b3-theme-background);
      padding: 8px 16px;
      border-radius: 4px;
      border: 1px solid var(--b3-theme-primary);
    `
    sortValueDisplay.textContent = button.sort.toString()
    sortDisplayContainer.appendChild(sortValueDisplay)
    
    const sortHint = document.createElement('div')
    sortHint.style.cssText = `
      font-size: 11px;
      color: var(--b3-theme-on-surface-light);
      text-align: center;
      margin-top: 4px;
      display: none;
    `
    sortHint.textContent = t('ui.buttonItems.desktop.131', undefined, '💡 拖动按钮调整位置，排序会自动更新')
    sortDisplayContainer.appendChild(sortHint)
    
    editForm.appendChild(sortDisplayContainer)
  }

  // 使用数据属性存储展开状态，设置统一的展开/收起处理器
  item.dataset.expanded = 'false'
  header.onclick = (e) => {
    // 过滤：不处理点击输入框、下拉框、按钮、开关
    const target = e.target as HTMLElement
    if (target.closest('button') || target.closest('input') || target.closest('select') || target.closest('.b3-switch')) return

    // 切换状态
    const currentState = item.dataset.expanded === 'true'
    item.dataset.expanded = (!currentState).toString()

    // 查找表单（通过 class 名称）
    const currentForm = item.querySelector('.toolbar-customizer-edit-form') as HTMLElement
    if (currentForm) {
      currentForm.style.display = (!currentState) ? 'flex' : 'none'
    }
    expandIcon.style.transform = (!currentState) ? 'rotate(180deg)' : 'rotate(0deg)'
  }

  item.appendChild(header)
  item.appendChild(editForm)
  return item
}

/**
 * 填充电脑端编辑表单
 * @param form - 表单元素
 * @param button - 按钮配置对象
 * @param iconSpan - 图标显示元素
 * @param infoDiv - 信息显示元素
 * @param item - 列表项元素
 * @param renderList - 重新渲染列表的回调函数
 * @param context - 依赖注入的上下文对象
 */
export function populateDesktopEditForm(
  form: HTMLElement,
  button: ButtonConfig,
  iconSpan: HTMLElement,
  infoDiv: HTMLElement,
  item: HTMLElement,
  renderList: (() => void) | undefined,
  context: DesktopButtonContext
): void {
  form.appendChild(createDesktopField(t('ui.buttonItems.desktop.132', undefined, '名称'), button.name, t('ui.buttonItems.desktop.133', undefined, '按钮名称'), (v) => {
    button.name = v
    const nameEl = infoDiv.querySelector('div:first-child')
    if (nameEl) nameEl.textContent = v
  }))
  // 构建功能类型选项数组（根据激活状态决定是否显示鲸鱼定制工具箱）
  const typeOptions = [
    { value: 'builtin-refresh', label: t('ui.buttonItems.desktop.134', undefined, '①基础功能：刷新重载全屏【简单】') },
    { value: 'template', label: t('ui.buttonItems.desktop.135', undefined, '②手写模板插入【简单】') },
    { value: 'shortcut', label: t('ui.buttonItems.desktop.136', undefined, '③电脑端快捷键【简单】') },
    { value: 'quick-note', label: t('ui.buttonItems.desktop.137', undefined, '④一键记事弹窗【简单】') },
    { value: 'click-sequence', label: t('ui.buttonItems.desktop.138', undefined, '⑤自动化模拟点击【难】') }
  ]
  if (context.isAuthorToolActivated()) {
    typeOptions.push(
      { value: 'author-tool', label: t('ui.buttonItems.desktop.139', undefined, '⑥鲸鱼定制工具箱') }
    )
  } else {
    typeOptions.push(
      { value: 'author-tool', label: t('ui.buttonItems.desktop.140', undefined, '⑥鲸鱼定制工具箱（跳转激活）') }
    )
  }
  form.appendChild(createDesktopSelectField(t('ui.buttonItems.desktop.141', undefined, '选择功能'), button.type, typeOptions, (v) => {
    // 如果选择的是鲸鱼定制工具箱但未激活，跳转到激活区域
    if (v === 'author-tool' && !context.isAuthorToolActivated()) {
      // 立即恢复 select 的值为原来的类型
      const selectElement = form.querySelector('select') as HTMLSelectElement
      if (selectElement) {
        selectElement.value = button.type || 'builtin-refresh'
      }
    
      // 直接点击"激活与权益"标签按钮
      requestAnimationFrame(() => {
        const activationTab = document.querySelector('button[data-tab="activation"]') as HTMLElement
        if (activationTab) {
          activationTab.click()
        } else {
          logger.warn('[Desktop Debug] activation tab button not found!')
        }
      })
      
      // 不更新 button.type，但要重新渲染表单以反映原始状态
      const newForm = document.createElement('div')
      newForm.className = 'toolbar-customizer-edit-form'
      newForm.style.cssText = form.style.cssText
      newForm.style.display = item.dataset.expanded === 'true' ? 'flex' : 'none'
      populateDesktopEditForm(newForm, button, iconSpan, infoDiv, item, renderList, context)
      form.replaceWith(newForm)
      return
    }

    button.type = v as any

    // 保存当前展开状态
    const wasExpanded = item.dataset.expanded === 'true'

    const newForm = document.createElement('div')
    newForm.className = 'toolbar-customizer-edit-form'
    newForm.style.cssText = form.style.cssText
    newForm.style.display = wasExpanded ? 'flex' : 'none'
    populateDesktopEditForm(newForm, button, iconSpan, infoDiv, item, renderList, context)
    form.replaceWith(newForm)

    // 更新类型描述显示
    const typeDesc = infoDiv.querySelector('div:last-child')
    if (typeDesc) {
      const typeLabels: Record<string, string> = {
        'builtin': t('ui.buttonItems.desktop.142', undefined, '扩展工具栏'),
        'builtin-refresh': t('ui.buttonItems.desktop.143', undefined, '①基础功能：刷新重载全屏【简单】'),
        'template': t('ui.buttonItems.desktop.144', undefined, '②手写模板插入【简单】'),
        'shortcut': t('ui.buttonItems.desktop.145', undefined, '③电脑端快捷键【简单】'),
        'quick-note': t('ui.buttonItems.desktop.146', undefined, '④一键记事弹窗【简单】'),
        'click-sequence': t('ui.buttonItems.desktop.147', undefined, '⑤自动化模拟点击【难】'),
        'author-tool': t('ui.buttonItems.desktop.148', undefined, '⑥鲸鱼定制工具箱')
      }
      typeDesc.textContent = typeLabels[button.type] || button.type
    }
  }))

  // 给未激活的鲸鱼定制工具箱选项添加特殊样式（重新渲染时也需要）
  if (!context.isAuthorToolActivated()) {
    requestAnimationFrame(() => {
      const selectElement = form.querySelector('select') as HTMLSelectElement;
      if (selectElement) {
        const options = selectElement.querySelectorAll('option');
        options.forEach(option => {
          if (option.value === 'author-tool') {
            option.style.cssText = 'background-color: rgba(139, 92, 246, 0.15); color: #8b5cf6; font-style: italic;';
          }
        });
      }
    });
  }

  // 电脑端隐藏'思源内置功能'类型，代码保留以便后续使用
  // if (button.type === 'builtin') {
  //   const builtinContainer = document.createElement('div')
  //   builtinContainer.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'
  //
  //   builtinContainer.appendChild(createDesktopField('按钮选择器', button.builtinId || '', 'menuSearch', (v) => { button.builtinId = v }))
  //
  //   const hint = document.createElement('div')
  //   hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
  //   hint.innerHTML = '💡 支持: id、data-id、data-type、class、按钮文本 <a href="#" style="color: var(--b3-theme-primary); text-decoration: none; font-weight: 500;">查看常用ID（部分） →</a>'
  //
  //   const link = hint.querySelector('a')
  //   if (link) {
  //     link.onclick = (e) => {
  //       e.preventDefault()
  //       setTimeout(() => {
  //         const settingItems = Array.from(document.querySelectorAll('.b3-label'))
  //         const helpSection = settingItems.find(item => {
  //           const descEl = item.querySelector('.b3-label__text')
  //           const text = descEl?.textContent
  //           return descEl && text?.includes('思源内置菜单ID参考')
  //         })
  //         if (helpSection) {
  //           helpSection.scrollIntoView({ behavior: 'smooth', block: 'center' })
  //           const helpElement = helpSection as HTMLElement
  //           const originalBg = helpElement.style.background
  //           helpElement.style.background = 'var(--b3-theme-primary-lightest)'
  //           setTimeout(() => {
  //             helpElement.style.background = originalBg
  //           }, 2000)
  //         }
  //       }, 100)
  //     }
  //   }
  //
  //   builtinContainer.appendChild(hint)
  //   form.appendChild(builtinContainer)
  // } else

  if (button.type === 'builtin-refresh') {
    const builtinRefreshContainer = document.createElement('div')
    builtinRefreshContainer.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    // 功能选择标题
    const titleLabel = document.createElement('label')
    titleLabel.textContent = t('ui.buttonItems.desktop.149', undefined, '选择功能')
    titleLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-surface);'
    builtinRefreshContainer.appendChild(titleLabel)

    // 创建三个功能按钮容器
    const buttonsContainer = document.createElement('div')
    buttonsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'

    // 定义三个功能选项
    const refreshOptions = [
      { value: 'refresh', label: t('ui.buttonItems.desktop.150', undefined, '① 刷新文档'), desc: t('ui.buttonItems.desktop.151', undefined, '重新加载当前编辑的文档') },
      { value: 'reload', label: t('ui.buttonItems.desktop.152', undefined, '② 重载思源'), desc: t('ui.buttonItems.desktop.153', undefined, '重新启动思源应用') },
      { value: 'fullscreen', label: t('ui.buttonItems.desktop.154', undefined, '③ 思源全屏切换'), desc: t('ui.buttonItems.desktop.155', undefined, '思源在全屏和普通模式之间切换') },
      { value: 'doc-fullscreen', label: t('ui.buttonItems.desktop.156', undefined, '④ 文档全屏切换'), desc: t('ui.buttonItems.desktop.157', undefined, '文档在全屏和普通模式之间切换') }
    ]

    // 创建每个功能的按钮组
    refreshOptions.forEach(option => {
      const optionDiv = document.createElement('div')
      optionDiv.style.cssText = `
        display: flex; align-items: center; gap: 10px; 
        padding: 8px; 
        border: 1px solid ${button.builtinRefreshType === option.value ? 'var(--b3-theme-primary)' : 'var(--b3-border-color)'}; 
        border-radius: 6px; 
        cursor: pointer; 
        background: ${button.builtinRefreshType === option.value ? 'rgba(59, 130, 246, 0.1)' : 'transparent'};
      `

      const radio = document.createElement('input')
      radio.type = 'radio'
      radio.name = 'builtinRefreshType'
      radio.value = option.value
      radio.checked = button.builtinRefreshType === option.value
      radio.style.cssText = 'transform: scale(1.2);'

      const labelDiv = document.createElement('div')
      labelDiv.style.cssText = 'flex: 1;'

      const label = document.createElement('div')
      label.textContent = option.label
      label.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'

      const desc = document.createElement('div')
      desc.textContent = option.desc
      desc.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); margin-top: 2px;'

      // 点击事件处理
      optionDiv.onclick = () => {
        // 清除其他选中状态
        const allRadios = buttonsContainer.querySelectorAll('input[type="radio"]')
        allRadios.forEach(r => (r as HTMLInputElement).checked = false)

        // 清除所有选项的选中样式
        const allOptionDivs = buttonsContainer.children
        for (let i = 0; i < allOptionDivs.length; i++) {
          const div = allOptionDivs[i] as HTMLElement
          div.style.borderColor = 'var(--b3-border-color)'
          div.style.backgroundColor = 'transparent'
        }

        // 选中当前项
        radio.checked = true
        button.builtinRefreshType = option.value as 'refresh' | 'reload' | 'fullscreen'

        // 设置当前选项的选中样式
        optionDiv.style.borderColor = 'var(--b3-theme-primary)'
        optionDiv.style.backgroundColor = 'rgba(59, 130, 246, 0.1)'
      }

      // 默认选中样式
      if (radio.checked) {
        optionDiv.style.borderColor = 'var(--b3-theme-primary)'
        optionDiv.style.backgroundColor = 'rgba(59, 130, 246, 0.1)'
      }

      labelDiv.appendChild(label)
      labelDiv.appendChild(desc)
      optionDiv.appendChild(radio)
      optionDiv.appendChild(labelDiv)
      buttonsContainer.appendChild(optionDiv)
    })

    builtinRefreshContainer.appendChild(buttonsContainer)

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
    hint.textContent = t('ui.buttonItems.desktop.158', undefined, '💡 选择要执行的思源功能')
    builtinRefreshContainer.appendChild(hint)

    form.appendChild(builtinRefreshContainer)
  } else if (button.type === 'template') {
    const templateField = document.createElement('div')
    templateField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'
    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.159', undefined, '模板内容')
    label.style.cssText = 'font-size: 13px;'
    const textarea = document.createElement('textarea')
    textarea.className = 'b3-text-field'
    textarea.value = button.template || ''
    textarea.style.cssText = 'resize: vertical; min-height: 80px;'
    textarea.onchange = () => { button.template = textarea.value }

    // 添加变量说明
    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; margin-top: 4px;'
    hint.innerHTML = `
      <div style="font-weight: 500; margin-bottom: 4px;">${t('ui.buttonItems.desktop.templateVarsHelp', undefined, '💡 支持的模板变量：')}</div>
      <div style="display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-family: monospace;">
        <code>{{date}}</code><span>${t('ui.buttonItems.desktop.templateVarDate', undefined, '当前日期 (2026-01-18)')}</span>
        <code>{{time}}</code><span>${t('ui.buttonItems.desktop.templateVarTime', undefined, '当前时间 (14:30:45)')}</span>
        <code>{{datetime}}</code><span>${t('ui.buttonItems.desktop.templateVarDatetime', undefined, '日期时间 (2026-01-18 14:30:45)')}</span>
        <code>{{year}}</code><span>${t('ui.buttonItems.desktop.templateVarYear', undefined, '年份 (2026)')}</span>
        <code>{{month}}</code><span>${t('ui.buttonItems.desktop.templateVarMonth', undefined, '月份 (01)')}</span>
        <code>{{day}}</code><span>${t('ui.buttonItems.desktop.templateVarDay', undefined, '日期 (18)')}</span>
        <code>{{hour}}</code><span>${t('ui.buttonItems.desktop.templateVarHour', undefined, '小时 (14)')}</span>
        <code>{{minute}}</code><span>${t('ui.buttonItems.desktop.templateVarMinute', undefined, '分钟 (30)')}</span>
        <code>{{second}}</code><span>${t('ui.buttonItems.desktop.templateVarSecond', undefined, '秒 (45)')}</span>
        <code>{{week}}</code><span>${t('ui.buttonItems.desktop.templateVarWeek', undefined, '星期几 (星期六)')}</span>
        <code>{{timestamp}}</code><span>${t('ui.buttonItems.desktop.templateVarTimestamp', undefined, 'Unix时间戳 (毫秒)')}</span>
        <code>{{newline}}</code><span>${t('ui.buttonItems.desktop.templateVarNewline', undefined, '换行符')}</span>
      </div>
    `

    // 笔记本ID配置（可选）
    const notebookIdLabel = document.createElement('label')
    notebookIdLabel.textContent = t('ui.buttonItems.desktop.160', undefined, '📚 追加到每日笔记（可选）')
    notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 12px;'

    const notebookIdInput = document.createElement('input')
    notebookIdInput.type = 'text'
    notebookIdInput.className = 'b3-text-field'
    notebookIdInput.placeholder = t('ui.buttonItems.desktop.161', undefined, '笔记本ID，留空则在当前编辑器光标位置插入')
    notebookIdInput.value = button.templateNotebookId || ''
    notebookIdInput.style.cssText = 'font-size: 13px;'
    notebookIdInput.onchange = () => { button.templateNotebookId = notebookIdInput.value }

    const notebookIdHint = document.createElement('div')
    notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    notebookIdHint.textContent = t('ui.buttonItems.desktop.162', undefined, '💡 填写笔记本ID后，点击按钮将直接追加到该笔记本的每日笔记；留空则需先选择编辑器')

    templateField.appendChild(label)
    templateField.appendChild(textarea)
    templateField.appendChild(hint)
    templateField.appendChild(notebookIdLabel)
    templateField.appendChild(notebookIdInput)
    templateField.appendChild(notebookIdHint)
    // 写入位置：默认追加到日记末尾，开关打开则插到日记最前面
    templateField.appendChild(createSwitchField(
      t('ui.buttonItems.templateDailyNoteTop', undefined, '⬆️ 追加到每日笔记顶部（关闭＝追加到末尾）'),
      button.templateDailyNotePosition === 'top',
      (value) => { button.templateDailyNotePosition = value ? 'top' : 'bottom' },
    ))
    form.appendChild(templateField)
  } else if (button.type === 'click-sequence') {
    // 点击序列配置
    const clickSequenceField = document.createElement('div')
    clickSequenceField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'

    // 标签行容器（包含标签和选择按钮）
    const labelRow = document.createElement('div')
    labelRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px;'

    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.163', undefined, '点击序列（每行一个选择器）')
    label.style.cssText = 'font-size: 13px;'
    labelRow.appendChild(label)

    // 预设按钮
    const presetBtn = document.createElement('button')
    presetBtn.className = 'b3-button b3-button--outline'
    presetBtn.textContent = t('ui.buttonItems.desktop.164', undefined, '选择模板')
    presetBtn.style.cssText = 'padding: 4px 12px; font-size: 12px; white-space: nowrap;'
    presetBtn.onclick = () => {
      showClickSequenceSelector({
        platform: 'desktop',
        onSelect: (sequence) => {
          const textarea = textareaContainer.querySelector('textarea') as HTMLTextAreaElement
          if (textarea) {
            textarea.value = sequence.join('\n')
            button.clickSequence = sequence
            // 更新行号显示
            ;(textareaContainer as any).updateLineNumbers()
          }
        }
      })
    }
    labelRow.appendChild(presetBtn)

    clickSequenceField.appendChild(labelRow)

    // 创建带行号的 textarea
    const textareaContainer = createLineNumberedTextarea(
      button.clickSequence?.join('\n') || '',
      (value) => {
        button.clickSequence = value.split('\n').filter(line => line.trim())
      }
    )
    clickSequenceField.appendChild(textareaContainer)

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
    hint.innerHTML = t('ui.buttonItems.desktop.clickSequenceHelp')
    clickSequenceField.appendChild(hint)

    form.appendChild(clickSequenceField)
  } else if (button.type === 'quick-note') {
    form.appendChild(createDesktopQuickNoteButtonHint())
    form.appendChild(createQuickNoteTargetDocIdField(button))
  } else if (button.type === 'shortcut') {
    // 快捷键配置
    const shortcutField = document.createElement('div')
    shortcutField.style.cssText = 'display: flex; flex-direction: column; gap: 4px;'

    const label = document.createElement('label')
    label.textContent = t('ui.buttonItems.desktop.165', undefined, '快捷键组合')
    label.style.cssText = 'font-size: 13px;'
    shortcutField.appendChild(label)

    const input = document.createElement('input')
    input.className = 'b3-text-field fn__flex-1'
    input.type = 'text'
    input.placeholder = t('ui.buttonItems.desktop.166', undefined, '快捷键格式：Alt+5 / Ctrl+B等')
    input.value = button.shortcutKey || ''
    input.style.cssText = 'font-family: monospace;'
    input.onchange = () => { button.shortcutKey = input.value }

    shortcutField.appendChild(input)

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; overflow-x: auto;'
    hint.innerHTML = `
      <table style="width: 100%; border-collapse: collapse; font-family: monospace;">
        <tr><td>💡${t('ui.buttonItems.desktop.shortcutHelp', undefined, '更多快捷键，请查看：思源桌面端➡设置➡快捷键')}</td></tr>
        <tr><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">${t('ui.buttonItems.desktop.shortcutKey', undefined, '快捷键')}</th><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">${t('ui.buttonItems.desktop.shortcutFunction', undefined, '功能')}</th></tr>
        <tr><td><code>Alt+5</code></td><td>${t('ui.buttonItems.desktop.shortcutDiary', undefined, '打开日记')}</td></tr>
        <tr><td><code>Alt+P</code></td><td>${t('ui.buttonItems.desktop.shortcutSettings', undefined, '打开设置')}</td></tr>
        <tr><td><code>Alt+Shift+P</code></td><td>${t('ui.buttonItems.desktop.shortcutCommand', undefined, '命令面板')}</td></tr>
        <tr><td><code>Ctrl+P</code></td><td>${t('ui.buttonItems.desktop.shortcutGlobalSearch', undefined, '全局搜索')}</td></tr>
        <tr><td><code>Ctrl+F</code></td><td>${t('ui.buttonItems.desktop.shortcutDocSearch', undefined, '当前文档搜索')}</td></tr>
        <tr><td><code>Ctrl+H</code></td><td>${t('ui.buttonItems.desktop.shortcutReplace', undefined, '替换')}</td></tr>
        <tr><td><code>Ctrl+N</code></td><td>${t('ui.buttonItems.desktop.shortcutNewDoc', undefined, '新建文档')}</td></tr>
        <tr><td><code>Alt+1</code></td><td>${t('ui.buttonItems.desktop.shortcutFileTree', undefined, '文件树')}</td></tr>
        <tr><td><code>Alt+2</code></td><td>${t('ui.buttonItems.desktop.shortcutOutline', undefined, '大纲')}</td></tr>
        <tr><td><code>Alt+3</code></td><td>${t('ui.buttonItems.desktop.shortcutBookmark', undefined, '书签')}</td></tr>
        <tr><td><code>Alt+4</code></td><td>${t('ui.buttonItems.desktop.shortcutTag', undefined, '标签')}</td></tr>
        <tr><td><code>Alt+7</code></td><td>${t('ui.buttonItems.desktop.shortcutBacklink', undefined, '反向链接')}</td></tr>
        <tr><td><code>Ctrl+W</code></td><td>${t('ui.buttonItems.desktop.shortcutCloseTab', undefined, '关闭标签页')}</td></tr>
      </table>
    `

    shortcutField.appendChild(hint)
    form.appendChild(shortcutField)
  }

  if (button.type === 'author-tool') {
    // 鲸鱼定制工具箱配置
    const authorToolField = document.createElement('div')
    authorToolField.style.cssText = 'display: flex; flex-direction: column; gap: 12px; padding: 12px; background: linear-gradient(135deg, rgba(139, 92, 246, 0.1), rgba(59, 130, 246, 0.08)); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 6px;'

    const header = document.createElement('div')
    header.style.cssText = 'display: flex; align-items: center; gap: 8px;'
    header.innerHTML = t('ui.buttonItems.desktop.167', undefined, '<span style="font-size: 16px;">🔐</span><span style="font-weight: 600; color: #8b5cf6;">鲸鱼定制工具箱配置</span>')
    authorToolField.appendChild(header)

    const desc = document.createElement('div')
    desc.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface-light);'
    desc.textContent = t('ui.buttonItems.desktop.168', undefined, '选择功能类型并配置相关参数。')
    authorToolField.appendChild(desc)

    // 子类型选择
    const subtypeLabel = document.createElement('label')
    subtypeLabel.textContent = t('ui.buttonItems.desktop.169', undefined, '功能类型')
    subtypeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    authorToolField.appendChild(subtypeLabel)

    const subtypeSelect = document.createElement('select')
    subtypeSelect.className = 'b3-text-field'
    subtypeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
    const currentSubtype = button.authorToolSubtype || 'button-sequence'
    subtypeSelect.innerHTML = `
      <option value="button-sequence" ${currentSubtype === 'button-sequence' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeButtonSequence', undefined, '① 连续点击自定义按钮')}</option>
      <option value="open-doc" ${currentSubtype === 'open-doc' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeOpenDoc', undefined, '② 打开指定ID块')}</option>
      <option value="database" ${currentSubtype === 'database' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDatabase', undefined, '③ 数据库悬浮弹窗')}</option>
      <option value="diary" ${currentSubtype === 'diary' || currentSubtype === 'diary-top' || currentSubtype === 'diary-bottom' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDiary', undefined, '④ 日记顶部或底部')}</option>
      <option value="life-log" ${currentSubtype === 'life-log' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeLifeLog', undefined, '⑤ 叶归LifeLog适配')}</option>
      <option value="popup-select" ${currentSubtype === 'popup-select' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypePopup', undefined, '⑥ 弹窗框模板选择')}</option>
      <option value="scroll-doc" ${currentSubtype === 'scroll-doc' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeScroll', undefined, '⑦ 滚动文档顶部或底部')}</option>
      <option value="image-upload" ${currentSubtype === 'image-upload' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeImage', undefined, '⑧ 图片快捷导入')}</option>
      <option value="mobile-tabs" ${currentSubtype === 'mobile-tabs' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeTabs', undefined, '⑨ 悬浮标签页Tab')}</option>
      <option value="mobile-outline" ${currentSubtype === 'mobile-outline' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeOutline', undefined, '⑩ 悬浮大纲')}</option>
      <option value="doc-nav" ${currentSubtype === 'doc-nav' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeDocNav', undefined, '⑪ 前一篇/后一篇文档')}</option>
	      <option value="slide-comment" ${currentSubtype === 'slide-comment' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeComment', undefined, '⑫ 滑动快速批注')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.desktop.trial', undefined, '（免费试用）')}</option>
	      <option value="tts" ${currentSubtype === 'tts' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeTts', undefined, '⑬ 文档朗读')}</option>
	      <option value="clear-empty-blocks" ${currentSubtype === 'clear-empty-blocks' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeClear', undefined, '⑭ 一键清理空块')}</option>
	      <option value="toggle-lock" ${currentSubtype === 'toggle-lock' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeLock', undefined, '⑮ 沉浸阅读模式')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.desktop.trial', undefined, '（免费试用）')}</option>
	      <option value="quick-attach" ${currentSubtype === 'quick-attach' ? 'selected' : ''}>${t('ui.buttonItems.desktop.subtypeAttach', undefined, '⑯ 快速添加附件')}</option>
	    `
	    subtypeSelect.onchange = () => {
	      button.authorToolSubtype = subtypeSelect.value as any
		      // 未激活时仅允许 toggle-lock / slide-comment
		      if (!context.isAuthorToolActivated() && subtypeSelect.value !== 'toggle-lock' && subtypeSelect.value !== 'slide-comment') {
		        subtypeSelect.value = 'toggle-lock'
		        button.authorToolSubtype = 'toggle-lock'
		        // 未激活提示（避免静默回弹让用户以为"点了没反应"）
		        showMessage(t('notification.activationRequired', undefined, '🔒 此功能需激活，请在「插件设置 → 激活与权益」中激活'), 2500, 'error')
		      }
	      ;(subtypeSelect as any).refreshForm?.()
    }
    authorToolField.appendChild(subtypeSelect)

    // 打开指定ID块配置区
    const docConfigDiv = document.createElement('div')
    docConfigDiv.id = 'open-doc-config'
    docConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    // 目标块ID
    const docIdLabel = document.createElement('label')
    docIdLabel.textContent = t('ui.buttonItems.desktop.170', undefined, '📄 目标块ID')
    docIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    docConfigDiv.appendChild(docIdLabel)

    const docIdInput = document.createElement('input')
    docIdInput.type = 'text'
    docIdInput.className = 'b3-text-field'
    docIdInput.placeholder = t('ui.buttonItems.desktop.171', undefined, '如: 20251215234003-j3i7wjc 或 20251215234003-j3i7wjc-a1b2c3')
    docIdInput.value = button.targetDocId || ''
    docIdInput.style.cssText = 'font-size: 13px;'
    docIdInput.onchange = () => { button.targetDocId = docIdInput.value }
    docConfigDiv.appendChild(docIdInput)

    const docIdHint = document.createElement('div')
    docIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    docIdHint.textContent = t('ui.buttonItems.desktop.172', undefined, '💡 支持文档ID（打开文档）或块ID（打开文档并定位到该块）')
    docConfigDiv.appendChild(docIdHint)

    authorToolField.appendChild(docConfigDiv)

    // 数据库悬浮弹窗配置区
    const dbConfigDiv = document.createElement('div')
    dbConfigDiv.id = 'db-config'
    dbConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 10px; background: color-mix(in srgb, var(--b3-theme-on-surface) 8%, transparent); border-radius: 6px;'

    // 数据库块ID
    const dbBlockIdLabel = document.createElement('label')
    dbBlockIdLabel.textContent = t('ui.buttonItems.desktop.173', undefined, '数据库块ID')
    dbBlockIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(dbBlockIdLabel)

    const dbBlockIdInput = document.createElement('input')
    dbBlockIdInput.type = 'text'
    dbBlockIdInput.className = 'b3-text-field'
    dbBlockIdInput.placeholder = t('ui.buttonItems.desktop.174', undefined, '如: 20251215234003-j3i7wjc')
    dbBlockIdInput.value = button.dbBlockId || ''
    dbBlockIdInput.style.cssText = 'font-size: 13px;'
    dbBlockIdInput.onchange = () => { button.dbBlockId = dbBlockIdInput.value }
    dbConfigDiv.appendChild(dbBlockIdInput)

    // 数据库ID（可选）
    const dbIdLabel = document.createElement('label')
    dbIdLabel.textContent = t('ui.buttonItems.desktop.175', undefined, '数据库ID（可选，留空则从块ID获取）')
    dbIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(dbIdLabel)

    const dbIdInput = document.createElement('input')
    dbIdInput.type = 'text'
    dbIdInput.className = 'b3-text-field'
    dbIdInput.placeholder = t('ui.buttonItems.desktop.176', undefined, '如: 20251215234003-4kzcfp3')
    dbIdInput.value = button.dbId || ''
    dbIdInput.style.cssText = 'font-size: 13px;'
    dbIdInput.onchange = () => { button.dbId = dbIdInput.value }
    dbConfigDiv.appendChild(dbIdInput)

    // 视图名称
    const viewNameLabel = document.createElement('label')
    viewNameLabel.textContent = t('ui.buttonItems.desktop.177', undefined, '视图名称')
    viewNameLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(viewNameLabel)

    const viewNameInput = document.createElement('input')
    viewNameInput.type = 'text'
    viewNameInput.className = 'b3-text-field'
    viewNameInput.placeholder = t('ui.buttonItems.desktop.178', undefined, '如: 今日DO表格')
    viewNameInput.value = button.viewName || ''
    viewNameInput.style.cssText = 'font-size: 13px;'
    viewNameInput.onchange = () => { button.viewName = viewNameInput.value }
    dbConfigDiv.appendChild(viewNameInput)

    // 主键列
    const primaryKeyLabel = document.createElement('label')
    primaryKeyLabel.textContent = t('ui.buttonItems.desktop.179', undefined, '主键列名称（用于点击跳转）')
    primaryKeyLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(primaryKeyLabel)

    const primaryKeyInput = document.createElement('input')
    primaryKeyInput.type = 'text'
    primaryKeyInput.className = 'b3-text-field'
    primaryKeyInput.placeholder = t('ui.buttonItems.desktop.180', undefined, '如: DO')
    primaryKeyInput.value = button.primaryKeyColumn || 'DO'
    primaryKeyInput.style.cssText = 'font-size: 13px;'
    primaryKeyInput.onchange = () => { button.primaryKeyColumn = primaryKeyInput.value }
    dbConfigDiv.appendChild(primaryKeyInput)

    // 起始时间
    const startTimeLabel = document.createElement('label')
    startTimeLabel.textContent = t('ui.buttonItems.desktop.181', undefined, '起始时间（now 或 HH:MM）')
    startTimeLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(startTimeLabel)

    const startTimeInput = document.createElement('input')
    startTimeInput.type = 'text'
    startTimeInput.className = 'b3-text-field'
    startTimeInput.placeholder = t('ui.buttonItems.desktop.182', undefined, '如: now 或 09:00')
    startTimeInput.value = button.startTimeStr || 'now'
    startTimeInput.style.cssText = 'font-size: 13px;'
    startTimeInput.onchange = () => { button.startTimeStr = startTimeInput.value }
    dbConfigDiv.appendChild(startTimeInput)

    // 行间额外分钟
    const extraMinutesInput = document.createElement('input')
    extraMinutesInput.type = 'number'
    extraMinutesInput.className = 'b3-text-field'
    extraMinutesInput.placeholder = t('ui.buttonItems.desktop.183', undefined, '如: 20')
    extraMinutesInput.value = (button.extraMinutes ?? 20).toString()
    extraMinutesInput.style.cssText = 'font-size: 13px;'
    extraMinutesInput.onchange = () => { button.extraMinutes = parseInt(extraMinutesInput.value) || 20 }
    dbConfigDiv.appendChild(extraMinutesInput)

    // 最大显示行数
    const maxRowsInput = document.createElement('input')
    maxRowsInput.type = 'number'
    maxRowsInput.className = 'b3-text-field'
    maxRowsInput.placeholder = t('ui.buttonItems.desktop.184', undefined, '如: 5')
    maxRowsInput.value = (button.maxRows ?? 5).toString()
    maxRowsInput.style.cssText = 'font-size: 13px;'
    maxRowsInput.onchange = () => { button.maxRows = parseInt(maxRowsInput.value) || 5 }
    dbConfigDiv.appendChild(maxRowsInput)

    // 显示模式
    const displayModeSelect = document.createElement('select')
    displayModeSelect.className = 'b3-text-field'
    displayModeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
    const currentDisplayMode = button.dbDisplayMode || 'cards'
    displayModeSelect.innerHTML = `
      <option value="cards" ${currentDisplayMode === 'cards' ? 'selected' : ''}>${t('ui.buttonItems.desktop.cardsMode', undefined, '卡片模式')}</option>
      <option value="table" ${currentDisplayMode === 'table' ? 'selected' : ''}>${t('ui.buttonItems.desktop.tableMode', undefined, '表格模式')}</option>
    `
    displayModeSelect.onchange = () => {
      button.dbDisplayMode = displayModeSelect.value as 'cards' | 'table'
      // 切换卡片模式配置显示
      const cardConfigDiv = document.getElementById('card-mode-config-mobile')
      if (cardConfigDiv) {
        cardConfigDiv.style.display = displayModeSelect.value === 'cards' ? 'flex' : 'none'
      }
    }
    dbConfigDiv.appendChild(displayModeSelect)

    // 卡片模式配置（仅卡片模式显示）
    const cardConfigDiv = document.createElement('div')
    cardConfigDiv.id = 'card-mode-config-mobile'
    cardConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px; margin-top: 8px;'
    if (currentDisplayMode !== 'cards') {
      cardConfigDiv.style.display = 'none'
    }

    // 容器高度
    const containerHeightLabel = document.createElement('label')
    containerHeightLabel.textContent = t('ui.buttonItems.desktop.185', undefined, '容器高度（卡片模式）')
    containerHeightLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    cardConfigDiv.appendChild(containerHeightLabel)

    const containerHeightInput = document.createElement('input')
    containerHeightInput.type = 'text'
    containerHeightInput.className = 'b3-text-field'
    containerHeightInput.placeholder = t('ui.buttonItems.desktop.186', undefined, '如: 700px（留空自动适应）')
    containerHeightInput.value = button.cardContainerHeight || ''
    containerHeightInput.style.cssText = 'font-size: 13px;'
    containerHeightInput.onchange = () => { button.cardContainerHeight = containerHeightInput.value }
    cardConfigDiv.appendChild(containerHeightInput)

    // 可滚动容器最大高度
    const scrollMaxHeightLabel = document.createElement('label')
    scrollMaxHeightLabel.textContent = t('ui.buttonItems.desktop.187', undefined, '可滚动容器最大高度（卡片模式）')
    scrollMaxHeightLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    cardConfigDiv.appendChild(scrollMaxHeightLabel)

    const scrollMaxHeightInput = document.createElement('input')
    scrollMaxHeightInput.type = 'text'
    scrollMaxHeightInput.className = 'b3-text-field'
    scrollMaxHeightInput.placeholder = t('ui.buttonItems.desktop.188', undefined, '如: 700px')
    scrollMaxHeightInput.value = button.cardScrollMaxHeight || '700px'
    scrollMaxHeightInput.style.cssText = 'font-size: 13px;'
    scrollMaxHeightInput.onchange = () => { button.cardScrollMaxHeight = scrollMaxHeightInput.value }
    cardConfigDiv.appendChild(scrollMaxHeightInput)

    dbConfigDiv.appendChild(cardConfigDiv)

    // 要显示的列名（逗号分隔）
    const showColumnsInput = document.createElement('input')
    showColumnsInput.type = 'text'
    showColumnsInput.className = 'b3-text-field'
    showColumnsInput.placeholder = t('ui.buttonItems.desktop.189', undefined, '如: DO,预计分钟,时间段')
    showColumnsInput.value = (button.showColumns || []).join(',')
    showColumnsInput.style.cssText = 'font-size: 13px;'
    showColumnsInput.onchange = () => {
      button.showColumns = showColumnsInput.value.split(',').map(s => s.trim()).filter(s => s)
    }
    dbConfigDiv.appendChild(showColumnsInput)

    // 时间段列名
    const timeRangeColLabel = document.createElement('label')
    timeRangeColLabel.textContent = t('ui.buttonItems.desktop.190', undefined, '时间段列名')
    timeRangeColLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    dbConfigDiv.appendChild(timeRangeColLabel)

    const timeRangeColInput = document.createElement('input')
    timeRangeColInput.type = 'text'
    timeRangeColInput.className = 'b3-text-field'
    timeRangeColInput.placeholder = t('ui.buttonItems.desktop.191', undefined, '如: 时间段')
    timeRangeColInput.value = button.timeRangeColumnName || '时间段'
    timeRangeColInput.style.cssText = 'font-size: 13px;'
    timeRangeColInput.onchange = () => { button.timeRangeColumnName = timeRangeColInput.value }
    dbConfigDiv.appendChild(timeRangeColInput)

    authorToolField.appendChild(dbConfigDiv)

    // 日记底部配置区（说明 + 笔记本ID + 等待时间配置）
    const diaryConfigDiv = document.createElement('div')
    diaryConfigDiv.id = 'diary-config'
    diaryConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 15px; background: linear-gradient(135deg, rgba(34, 197, 94, 0.1), rgba(59, 130, 246, 0.1)); border-radius: 8px; border: 1px solid rgba(34, 197, 94, 0.3);'

    const diaryTitle = document.createElement('div')
    diaryTitle.style.cssText = 'font-size: 14px; font-weight: 600; color: #22c55e; display: flex; align-items: center; gap: 8px;'
    diaryTitle.innerHTML = t('ui.buttonItems.desktop.192', undefined, '<span>📇</span><span>功能说明</span>')
    diaryConfigDiv.appendChild(diaryTitle)

    const diaryDesc = document.createElement('div')
    diaryDesc.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); line-height: 1.6;'
    diaryDesc.innerHTML = t('ui.buttonItems.desktop.193', undefined, '此功能会：<br>1. 使用快捷键 <b>Alt+5</b> 或 API 打开日记<br>2. 根据下方设置决定跳转位置<br>💡 配置笔记本ID后将直接使用API，无需弹窗选择')
    diaryConfigDiv.appendChild(diaryDesc)

    // 位置选择配置
    const diaryPositionContainer = document.createElement('div')
    diaryPositionContainer.style.cssText = 'display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 12px; background: rgba(66, 133, 244, 0.08); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.2);'

    const diaryPositionLabel = document.createElement('label')
    diaryPositionLabel.textContent = t('ui.buttonItems.desktop.194', undefined, '📍 打开后位置')
    diaryPositionLabel.style.cssText = 'font-size: 14px; color: var(--b3-theme-primary); font-weight: 600; display: flex; align-items: center; gap: 6px;'
    diaryPositionContainer.appendChild(diaryPositionLabel)

    const diaryPositionOptions = document.createElement('div')
    diaryPositionOptions.style.cssText = 'display: flex; flex-direction: column; gap: 12px;'

    const currentPosition = button.diaryPosition || 'bottom'

    // 顶部选项
    const diaryTopRadioContainer = document.createElement('label')
    diaryTopRadioContainer.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
    diaryTopRadioContainer.addEventListener('mouseenter', () => { diaryTopRadioContainer.style.background = 'rgba(66, 133, 244, 0.08)' })
    diaryTopRadioContainer.addEventListener('mouseleave', () => { diaryTopRadioContainer.style.background = 'transparent' })
    const diaryTopRadio = document.createElement('input')
    diaryTopRadio.type = 'radio'
    diaryTopRadio.name = `diary-position-${button.id}`  // 使用按钮ID确保唯一性
    diaryTopRadio.value = 'top'
    diaryTopRadio.checked = currentPosition === 'top'
    diaryTopRadio.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
    diaryTopRadio.addEventListener('change', () => {
      if (diaryTopRadio.checked) {
        button.diaryPosition = 'top'
      }
    })
    diaryTopRadioContainer.appendChild(diaryTopRadio)
    diaryTopRadioContainer.appendChild(document.createTextNode(t('ui.buttonItems.desktop.diaryTop', undefined, '⬆️ 日记顶部')))
    diaryPositionOptions.appendChild(diaryTopRadioContainer)

    // 底部选项
    const diaryBottomRadioContainer = document.createElement('label')
    diaryBottomRadioContainer.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
    diaryBottomRadioContainer.addEventListener('mouseenter', () => { diaryBottomRadioContainer.style.background = 'rgba(66, 133, 244, 0.08)' })
    diaryBottomRadioContainer.addEventListener('mouseleave', () => { diaryBottomRadioContainer.style.background = 'transparent' })
    const diaryBottomRadio = document.createElement('input')
    diaryBottomRadio.type = 'radio'
    diaryBottomRadio.name = `diary-position-${button.id}`  // 使用按钮ID确保唯一性
    diaryBottomRadio.value = 'bottom'
    diaryBottomRadio.checked = currentPosition === 'bottom'
    diaryBottomRadio.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
    diaryBottomRadio.addEventListener('change', () => {
      if (diaryBottomRadio.checked) {
        button.diaryPosition = 'bottom'
      }
    })
    diaryBottomRadioContainer.appendChild(diaryBottomRadio)
    diaryBottomRadioContainer.appendChild(document.createTextNode(t('ui.buttonItems.desktop.diaryBottom', undefined, '⬇️ 日记底部')))
    diaryPositionOptions.appendChild(diaryBottomRadioContainer)

    diaryPositionContainer.appendChild(diaryPositionOptions)

    // 保存单选按钮引用，用于刷新状态
    ;(diaryPositionOptions as any).diaryTopRadio = diaryTopRadio
    ;(diaryPositionOptions as any).diaryBottomRadio = diaryBottomRadio

    diaryConfigDiv.appendChild(diaryPositionContainer)

    // 笔记本ID配置
    const diaryNotebookIdContainer2 = document.createElement('div')
    diaryNotebookIdContainer2.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

    const diaryNotebookIdLabel2 = document.createElement('label')
    diaryNotebookIdLabel2.textContent = t('ui.buttonItems.desktop.195', undefined, '📚 笔记本ID（可选）')
    diaryNotebookIdLabel2.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
    diaryNotebookIdContainer2.appendChild(diaryNotebookIdLabel2)

    const diaryNotebookIdInput2 = document.createElement('input')
    diaryNotebookIdInput2.type = 'text'
    diaryNotebookIdInput2.className = 'b3-text-field'
    diaryNotebookIdInput2.value = button.diaryNotebookId || ''
    diaryNotebookIdInput2.placeholder = t('ui.buttonItems.desktop.196', undefined, '留空则使用 Alt+5 快捷键，如：20250101000000-aaaaaa')
    diaryNotebookIdInput2.style.cssText = 'font-size: 13px;'
    diaryNotebookIdInput2.addEventListener('input', () => {
      button.diaryNotebookId = diaryNotebookIdInput2.value
    })
    diaryNotebookIdContainer2.appendChild(diaryNotebookIdInput2)

    const diaryNotebookIdHint2 = document.createElement('div')
    diaryNotebookIdHint2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
    diaryNotebookIdHint2.textContent = t('ui.buttonItems.desktop.197', undefined, '💡 填写后将直接调用API创建日记，不会弹出选择框')
    diaryNotebookIdContainer2.appendChild(diaryNotebookIdHint2)

    diaryConfigDiv.appendChild(diaryNotebookIdContainer2)

    // 等待时间配置（移动端）
    const waitTimeContainer = document.createElement('div')
    waitTimeContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

    const waitTimeLabel = document.createElement('label')
    waitTimeLabel.textContent = t('ui.buttonItems.desktop.198', undefined, '⏱ 移动端等待时间（毫秒）')
    waitTimeLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
    waitTimeContainer.appendChild(waitTimeLabel)

    const waitTimeInput = document.createElement('input')
    waitTimeInput.type = 'number'
    waitTimeInput.className = 'b3-text-field'
    waitTimeInput.value = String(button.diaryWaitTime || 1000)
    waitTimeInput.placeholder = t('ui.buttonItems.desktop.199', undefined, '默认 1000')
    waitTimeInput.style.cssText = 'font-size: 13px;'
    waitTimeInput.addEventListener('input', () => {
      button.diaryWaitTime = parseInt(waitTimeInput.value) || 1000
    })
    waitTimeContainer.appendChild(waitTimeInput)

    const waitTimeHint = document.createElement('div')
    waitTimeHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
    waitTimeHint.textContent = t('ui.buttonItems.desktop.200', undefined, '💡 移动端加载日记较慢时可增加此值，范围 100-10000ms')
    waitTimeContainer.appendChild(waitTimeHint)

    diaryConfigDiv.appendChild(waitTimeContainer)

    authorToolField.appendChild(diaryConfigDiv)

    // 叶归LifeLog适配配置区
    const lifeLogConfigDiv = document.createElement('div')
    lifeLogConfigDiv.id = 'life-log-config'
    lifeLogConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'
    
    // 笔记本ID输入
    const notebookIdLabel = document.createElement('label')
    notebookIdLabel.textContent = t('ui.buttonItems.desktop.201', undefined, '📚 笔记本ID')
    notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
    lifeLogConfigDiv.appendChild(notebookIdLabel)
    
    const notebookIdInput = document.createElement('input')
    notebookIdInput.type = 'text'
    notebookIdInput.className = 'b3-text-field'
    notebookIdInput.placeholder = t('ui.buttonItems.desktop.202', undefined, '请输入笔记本ID，如：20250101000000-aaaaaa')
    notebookIdInput.value = button.lifeLogNotebookId || ''
    notebookIdInput.style.cssText = 'font-size: 13px;'
    notebookIdInput.onchange = () => { button.lifeLogNotebookId = notebookIdInput.value }
    lifeLogConfigDiv.appendChild(notebookIdInput)
    
    const notebookIdHint = document.createElement('div')
    notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    notebookIdHint.textContent = t('ui.buttonItems.desktop.203', undefined, '💡 指定内容将要追加到的笔记本ID，不能为空')
    lifeLogConfigDiv.appendChild(notebookIdHint)
    
    // 分类选项输入
    const categoriesLabel = document.createElement('label')
    categoriesLabel.textContent = t('ui.buttonItems.desktop.204', undefined, '📝 分类选项（每行一个）')
    categoriesLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(categoriesLabel)

    const categoriesTextarea = document.createElement('textarea')
    categoriesTextarea.className = 'b3-text-field'
    categoriesTextarea.value = button.lifeLogCategories?.join('\n') || '学习\n工作\n生活'
    categoriesTextarea.placeholder = t('ui.buttonItems.desktop.205', undefined, '每行输入一个分类，例如：\n学习\n工作\n生活')
    categoriesTextarea.rows = 4
    categoriesTextarea.style.cssText = 'font-size: 13px; resize: vertical; min-height: 100px;'
    categoriesTextarea.onchange = () => { 
      button.lifeLogCategories = categoriesTextarea.value.split('\n').map(cat => cat.trim()).filter(cat => cat)
    }
    lifeLogConfigDiv.appendChild(categoriesTextarea)

    const categoriesHint = document.createElement('div')
    categoriesHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    categoriesHint.textContent = t('ui.buttonItems.desktop.206', undefined, '💡 每行输入一个分类选项，点击按钮后会弹出选择对话框')
    lifeLogConfigDiv.appendChild(categoriesHint)

    // 分类按钮字体大小
    const fontSizeLabel = document.createElement('label')
    fontSizeLabel.textContent = t('ui.buttonItems.desktop.207', undefined, '🔤 分类按钮字体大小（px）')
    fontSizeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(fontSizeLabel)

    const fontSizeInput = document.createElement('input')
    fontSizeInput.type = 'number'
    fontSizeInput.className = 'b3-text-field'
    fontSizeInput.min = '8'
    fontSizeInput.max = '24'
    fontSizeInput.value = String(button.lifeLogCatFontSize ?? 14)
    fontSizeInput.style.cssText = 'font-size: 13px; width: 80px;'
    fontSizeInput.onchange = () => { button.lifeLogCatFontSize = Number(fontSizeInput.value) || 14 }
    lifeLogConfigDiv.appendChild(fontSizeInput)

    // 分类按钮内边距
    const paddingLabel = document.createElement('label')
    paddingLabel.textContent = t('ui.buttonItems.desktop.208', undefined, '📐 分类按钮上下边距（px）')
    paddingLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(paddingLabel)

    const paddingInput = document.createElement('input')
    paddingInput.type = 'number'
    paddingInput.className = 'b3-text-field'
    paddingInput.min = '2'
    paddingInput.max = '20'
    paddingInput.value = String(button.lifeLogCatPadding ?? 8)
    paddingInput.style.cssText = 'font-size: 13px; width: 80px;'
    paddingInput.onchange = () => { button.lifeLogCatPadding = Number(paddingInput.value) || 8 }
    lifeLogConfigDiv.appendChild(paddingInput)

    // 分类按钮左右边距
    const hPaddingLabel = document.createElement('label')
    hPaddingLabel.textContent = t('ui.buttonItems.desktop.209', undefined, '↔️ 分类按钮左右边距（px）')
    hPaddingLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(hPaddingLabel)

    const hPaddingInput = document.createElement('input')
    hPaddingInput.type = 'number'
    hPaddingInput.className = 'b3-text-field'
    hPaddingInput.min = '2'
    hPaddingInput.max = '32'
    hPaddingInput.value = String(button.lifeLogCatHPadding ?? 4)
    hPaddingInput.style.cssText = 'font-size: 13px; width: 80px;'
    hPaddingInput.onchange = () => { button.lifeLogCatHPadding = Number(hPaddingInput.value) || 4 }
    lifeLogConfigDiv.appendChild(hPaddingInput)

    // 输入框字体大小
    const inputFontSizeLabel = document.createElement('label')
    inputFontSizeLabel.textContent = t('ui.buttonItems.desktop.210', undefined, '📝 输入框字体大小（px）')
    inputFontSizeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
    lifeLogConfigDiv.appendChild(inputFontSizeLabel)

    const inputFontSizeInput = document.createElement('input')
    inputFontSizeInput.type = 'number'
    inputFontSizeInput.className = 'b3-text-field'
    inputFontSizeInput.min = '10'
    inputFontSizeInput.max = '24'
    inputFontSizeInput.value = String(button.lifeLogInputFontSize ?? 14)
    inputFontSizeInput.style.cssText = 'font-size: 13px; width: 80px;'
    inputFontSizeInput.onchange = () => { button.lifeLogInputFontSize = Number(inputFontSizeInput.value) || 14 }
    lifeLogConfigDiv.appendChild(inputFontSizeInput)

    // 全局快捷键开关（独立卡片式，突出显示）
    const globalCaptureCard = document.createElement('div')
    globalCaptureCard.style.cssText = 'margin-top: 12px; padding: 12px; border: 1.5px solid var(--b3-theme-primary); border-radius: 10px; background: var(--b3-theme-primary-lightest, rgba(0,122,255,0.04));'
    const globalCaptureLabel = document.createElement('label')
    globalCaptureLabel.style.cssText = 'display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; cursor: pointer; color: var(--b3-theme-on-background);'
    const globalCaptureCheckbox = document.createElement('input')
    globalCaptureCheckbox.type = 'checkbox'
    globalCaptureCheckbox.checked = button.lifelogGlobalCaptureEnabled === true
    globalCaptureCheckbox.onchange = () => { button.lifelogGlobalCaptureEnabled = globalCaptureCheckbox.checked }
    globalCaptureLabel.appendChild(globalCaptureCheckbox)
    globalCaptureLabel.appendChild(document.createTextNode(t('ui.buttonItems.desktop.globalShortcut', undefined, '⌨️ 启用全局快捷键 Alt Shift L')))
    globalCaptureCard.appendChild(globalCaptureLabel)
    const captureHint = document.createElement('div')
    captureHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); margin-top: 6px; margin-left: 26px;'
    captureHint.textContent = t('ui.buttonItems.desktop.211', undefined, '开启后，在任何界面按 Alt Shift L 即可呼出 LifeLog 对话框。如需修改快捷键，请在电脑端快捷键配置（Keymap）中搜索「叶归LifeLog」。弹窗内快捷键：Shift+方向键 选分类，Shift+Enter 发送，Esc 关闭')
    globalCaptureCard.appendChild(captureHint)
    lifeLogConfigDiv.appendChild(globalCaptureCard)

    authorToolField.appendChild(lifeLogConfigDiv)

    // 弹窗框模板选择配置区
    const popupSelectConfigDiv = document.createElement('div')
    popupSelectConfigDiv.id = 'popup-select-config-2'
    popupSelectConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const popupSelectTitle2 = document.createElement('label')
    popupSelectTitle2.textContent = t('ui.buttonItems.desktop.212', undefined, '📋 模板列表')
    popupSelectTitle2.style.cssText = 'font-size: 13px; font-weight: 500;'
    popupSelectConfigDiv.appendChild(popupSelectTitle2)

    const popupSelectHint2 = document.createElement('div')
    popupSelectHint2.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    popupSelectHint2.textContent = t('ui.buttonItems.desktop.213', undefined, '💡 左边填模板名称（显示在弹窗上），右边填插入的模板内容')
    popupSelectConfigDiv.appendChild(popupSelectHint2)

    const popupSelectRowsContainer2 = document.createElement('div')
    popupSelectRowsContainer2.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
    popupSelectConfigDiv.appendChild(popupSelectRowsContainer2)

    if (!button.popupSelectTemplates || button.popupSelectTemplates.length === 0) {
      button.popupSelectTemplates = [
        { name: '', content: '' },
        { name: '', content: '' },
        { name: '', content: '' }
      ]
    }

    const renderPopupSelectRows2 = () => {
      popupSelectRowsContainer2.innerHTML = ''
      button.popupSelectTemplates!.forEach((tpl, idx) => {
        const row = document.createElement('div')
        row.style.cssText = 'display: flex; align-items: center; gap: 6px;'

        const nameInput = document.createElement('input')
        nameInput.type = 'text'
        nameInput.className = 'b3-text-field'
        nameInput.placeholder = t('ui.buttonItems.desktop.214', undefined, '模板名称')
        nameInput.value = tpl.name
        nameInput.style.cssText = 'font-size: 13px; flex: 1; min-width: 0;'
        nameInput.onchange = () => { button.popupSelectTemplates![idx].name = nameInput.value }

        const contentInput = document.createElement('input')
        contentInput.type = 'text'
        contentInput.className = 'b3-text-field'
        contentInput.placeholder = t('ui.buttonItems.desktop.215', undefined, '模板内容')
        contentInput.value = tpl.content
        contentInput.style.cssText = 'font-size: 13px; flex: 2; min-width: 0;'
        contentInput.onchange = () => { button.popupSelectTemplates![idx].content = contentInput.value }

        const deleteBtn = document.createElement('button')
        deleteBtn.textContent = '✕'
        deleteBtn.style.cssText = 'padding: 4px 8px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 12px; flex-shrink: 0;'
        deleteBtn.onclick = () => {
          if (button.popupSelectTemplates!.length > 1) {
            button.popupSelectTemplates!.splice(idx, 1)
            renderPopupSelectRows2()
          }
        }

        row.appendChild(nameInput)
        row.appendChild(contentInput)
        row.appendChild(deleteBtn)
        popupSelectRowsContainer2.appendChild(row)
      })
    }
    renderPopupSelectRows2()

    const addRowBtn2 = document.createElement('button')
    addRowBtn2.textContent = t('ui.buttonItems.desktop.216', undefined, '+ 添加模板')
    addRowBtn2.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
    addRowBtn2.onclick = () => {
      button.popupSelectTemplates!.push({ name: '', content: '' })
      renderPopupSelectRows2()
    }
    popupSelectConfigDiv.appendChild(addRowBtn2)

    authorToolField.appendChild(popupSelectConfigDiv)

    // 连续点击自定义按钮配置区
    const buttonSequenceConfigDiv = document.createElement('div')
    buttonSequenceConfigDiv.id = 'button-sequence-config-2'
    buttonSequenceConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const buttonSequenceTitle2 = document.createElement('label')
    buttonSequenceTitle2.textContent = t('ui.buttonItems.desktop.217', undefined, '🔗 按钮序列')
    buttonSequenceTitle2.style.cssText = 'font-size: 13px; font-weight: 500;'
    buttonSequenceConfigDiv.appendChild(buttonSequenceTitle2)

    const buttonSequenceHint2 = document.createElement('div')
    buttonSequenceHint2.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
    buttonSequenceHint2.textContent = t('ui.buttonItems.desktop.218', undefined, '💡 左边选择要点击的按钮，右边填点击后等待的间隔时间（毫秒）')
    buttonSequenceConfigDiv.appendChild(buttonSequenceHint2)

    const buttonSequenceRowsContainer2 = document.createElement('div')
    buttonSequenceRowsContainer2.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
    buttonSequenceConfigDiv.appendChild(buttonSequenceRowsContainer2)

    if (!button.buttonSequenceSteps || button.buttonSequenceSteps.length === 0) {
      button.buttonSequenceSteps = [
        { buttonId: '', buttonName: '', delayMs: 200 },
        { buttonId: '', buttonName: '', delayMs: 200 },
        { buttonId: '', buttonName: '', delayMs: 200 }
      ]
    }
    // 兼容性处理：为旧数据添加 buttonId 字段
    button.buttonSequenceSteps.forEach(step => {
      if (!step.buttonId) {
        const matchedBtn = context.buttonConfigs.find(b => b.name === step.buttonName)
        step.buttonId = matchedBtn ? matchedBtn.id : ''
      }
    })

    // 获取可选择的按钮列表（排除当前按钮自己和扩展工具栏按钮，按 sort 排序）
    const getAvailableButtons2 = () => {
      return context.buttonConfigs
        .filter(btn => btn.id !== button.id && btn.id !== 'overflow-button-mobile' && btn.id !== 'overflow-button-desktop')
        .sort((a, b) => a.sort - b.sort)
    }

    const renderButtonSequenceRows2 = () => {
      buttonSequenceRowsContainer2.innerHTML = ''
      const availableButtons = getAvailableButtons2()
      
      button.buttonSequenceSteps!.forEach((step, idx) => {
        const row = document.createElement('div')
        row.style.cssText = 'display: flex; align-items: center; gap: 6px;'

        // 改为下拉选择框
        const nameSelect = document.createElement('select')
        nameSelect.className = 'b3-select'
        nameSelect.style.cssText = 'max-width: 100%; min-width: 0; flex: 1;' // 添加样式防止超出容器

        // 使用 DOM 方式构建选项（避免 HTML 转义问题）
        const defaultOption = document.createElement('option')
        defaultOption.value = ''
        defaultOption.textContent = t('ui.buttonItems.desktop.219', undefined, '-- 请选择按钮 --')
        nameSelect.appendChild(defaultOption)

        availableButtons.forEach((btn) => {
          const option = document.createElement('option')
          option.value = btn.id  // 使用按钮ID作为value，避免名称重复问题
          
          // 根据图标类型显示不同的占位符
          let iconDisplay = btn.icon
          if (btn.icon.startsWith('icon')) {
            // 思源内置图标
            iconDisplay = '⭐'
          } else if (/\.(png|jpg|jpeg|gif|svg)$/i.test(btn.icon)) {
            // 图片图标（包括阿里图标等本地图标）
            iconDisplay = '🖼️'  // 使用图片图标表示
          }
          
          option.textContent = `${iconDisplay} ${getButtonDisplayName(btn)}`
          // 通过ID匹配当前选中的按钮（使用 buttonId 而不是 buttonName）
          if (step.buttonId === btn.id) {
            option.selected = true
          }
          nameSelect.appendChild(option)
        })

        nameSelect.onchange = () => {
          // 根据选中的ID找到对应的按钮名称
          const selectedBtn = availableButtons.find(b => b.id === nameSelect.value)
          if (selectedBtn) {
            button.buttonSequenceSteps![idx].buttonId = selectedBtn.id
            button.buttonSequenceSteps![idx].buttonName = selectedBtn.name
          }
        }

        const delayInput = document.createElement('input')
        delayInput.type = 'number'
        delayInput.className = 'b3-text-field'
        delayInput.placeholder = t('ui.buttonItems.desktop.220', undefined, '间隔(ms)')
        delayInput.value = String(step.delayMs || 200)
        delayInput.style.cssText = 'font-size: 13px; flex: 1; min-width: 60px; max-width: 100%;' // 添加样式防止超出容器
        delayInput.onchange = () => { button.buttonSequenceSteps![idx].delayMs = parseInt(delayInput.value) || 200 }

        const deleteBtn = document.createElement('button')
        deleteBtn.textContent = '✕'
        deleteBtn.style.cssText = 'padding: 4px 8px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 12px; flex-shrink: 0;'
        deleteBtn.onclick = () => {
          if (button.buttonSequenceSteps!.length > 1) {
            button.buttonSequenceSteps!.splice(idx, 1)
            renderButtonSequenceRows2()
          }
        }

        row.appendChild(nameSelect)
        row.appendChild(delayInput)
        row.appendChild(deleteBtn)
        buttonSequenceRowsContainer2.appendChild(row)
      })
    }
    renderButtonSequenceRows2()

    const addSequenceRowBtn2 = document.createElement('button')
    addSequenceRowBtn2.textContent = t('ui.buttonItems.desktop.221', undefined, '+ 添加步骤')
    addSequenceRowBtn2.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
    addSequenceRowBtn2.onclick = () => {
      button.buttonSequenceSteps!.push({ buttonId: '', buttonName: '', delayMs: 200 })
      renderButtonSequenceRows2()
    }
    buttonSequenceConfigDiv.appendChild(addSequenceRowBtn2)

    authorToolField.appendChild(buttonSequenceConfigDiv)

    // 滚动文档配置区
    const scrollDocConfigDiv = document.createElement('div')
    scrollDocConfigDiv.id = 'scroll-doc-config-2'
    scrollDocConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    const scrollDocTitle2 = document.createElement('label')
    scrollDocTitle2.textContent = t('ui.buttonItems.desktop.222', undefined, '📜 滚动方向')
    scrollDocTitle2.style.cssText = 'font-size: 13px; font-weight: 500;'
    scrollDocConfigDiv.appendChild(scrollDocTitle2)

    // 单选按钮组
    const radioContainer2 = document.createElement('div')
    radioContainer2.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

    const currentDirection2 = button.scrollDirection || 'top'

    // 滚动到顶部选项
    const topRadioWrapper2 = document.createElement('label')
    topRadioWrapper2.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;'
    const topRadio2 = document.createElement('input')
    topRadio2.type = 'radio'
    topRadio2.name = `scroll-direction-2-${button.id}`
    topRadio2.value = 'top'
    topRadio2.checked = currentDirection2 === 'top'
    topRadio2.onchange = () => { button.scrollDirection = 'top' }
    topRadioWrapper2.appendChild(topRadio2)
    topRadioWrapper2.appendChild(document.createTextNode(t('ui.buttonItems.desktop.scrollTop', undefined, '滚动文档顶部')))
    radioContainer2.appendChild(topRadioWrapper2)

    // 滚动到底部选项
    const bottomRadioWrapper2 = document.createElement('label')
    bottomRadioWrapper2.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;'
    const bottomRadio2 = document.createElement('input')
    bottomRadio2.type = 'radio'
    bottomRadio2.name = `scroll-direction-2-${button.id}`
    bottomRadio2.value = 'bottom'
    bottomRadio2.checked = currentDirection2 === 'bottom'
    bottomRadio2.onchange = () => { button.scrollDirection = 'bottom' }
    bottomRadioWrapper2.appendChild(bottomRadio2)
    bottomRadioWrapper2.appendChild(document.createTextNode(t('ui.buttonItems.desktop.scrollBottom', undefined, '滚动文档底部')))
    radioContainer2.appendChild(bottomRadioWrapper2)

    scrollDocConfigDiv.appendChild(radioContainer2)
    authorToolField.appendChild(scrollDocConfigDiv)

    // 图片快捷导入配置区
    const img2UploadConfigDiv = document.createElement('div')
    img2UploadConfigDiv.id = 'image-upload-config-2'
    img2UploadConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

    // 功能说明
    const img2Desc = document.createElement('div')
    img2Desc.innerHTML = `
      <div style="font-size: 12px; color: #60a5fa; margin-bottom: 8px;">
        ${t('ui.buttonItems.desktop.imageHelp', undefined, '📸 <strong>使用说明：</strong>选择本地图片后自动上传并插入到今日日记底部')}
      </div>
      <div style="font-size: 11px; color: var(--b3-theme-on-surface-light); background: var(--b3-theme-surface-light); padding: 6px 10px; border-radius: 6px; margin-bottom: 10px; line-height: 1.5;">
        ${t('ui.buttonItems.desktop.imagePopupHelp', undefined, '💡 <strong>记事弹窗插入：</strong>若在「一键记事」中开启<strong>思源块编辑模式</strong>，点击图片按钮会直接插入到弹窗编辑器光标位置（支持多选、连续插入），不再追加到日记。开启下方「无光标时先弹窗输入内容再选图」开关后，在弹窗内点击图片按钮会直接使用当前输入内容作为模板内容，选图后按模板写入日记底部。')}
      </div>
    `
    img2UploadConfigDiv.appendChild(img2Desc)

    // 笔记本ID
    const img2NotebookRow = document.createElement('div')
    img2NotebookRow.style.cssText = 'display: flex; align-items: center; gap: 8px;'

    const img2NotebookLabel = document.createElement('label')
    img2NotebookLabel.innerHTML = t('ui.buttonItems.desktop.223', undefined, '📓 <strong>日记笔记本ID</strong>')
    img2NotebookLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-background); min-width: 120px; flex-shrink: 0;'

    const img2NotebookInput = document.createElement('input')
    img2NotebookInput.className = 'b3-text-field'
    img2NotebookInput.type = 'text'
    img2NotebookInput.value = button.imageUploadNotebookId || ''
    img2NotebookInput.placeholder = t('ui.buttonItems.desktop.224', undefined, '输入日记所在笔记本ID')
    img2NotebookInput.style.cssText = 'width: 100%; font-size: 14px; padding: 6px 8px;'
    img2NotebookInput.onchange = () => { button.imageUploadNotebookId = img2NotebookInput.value }

    img2NotebookRow.appendChild(img2NotebookLabel)
    img2NotebookRow.appendChild(img2NotebookInput)
    img2UploadConfigDiv.appendChild(img2NotebookRow)

    // 无光标时弹窗输入 + 模板设置
    img2UploadConfigDiv.appendChild(createImagePromptConfigField(button))

	    authorToolField.appendChild(img2UploadConfigDiv)

	    // 折叠样式选择（⑨⑩ 共用）
	    const collapseStyleConfigDiv2 = document.createElement('div')
	    collapseStyleConfigDiv2.id = 'collapse-style-config-desktop-2'
	    collapseStyleConfigDiv2.style.cssText = 'display: none; flex-direction: column; gap: 6px; margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

	    const collapseStyleLabel2 = document.createElement('label')
	    collapseStyleLabel2.style.cssText = 'font-size: 13px; font-weight: 500; margin-bottom: 4px;'
	    collapseStyleLabel2.textContent = t('ui.buttonItems.desktop.225', undefined, '折叠样式')
	    collapseStyleConfigDiv2.appendChild(collapseStyleLabel2)

	    const currentCollapseStyle2 = button.collapseStyle || 'preview'
	    const collapseStyleItems2 = [
	      { value: 'preview', label: t('ui.buttonItems.desktop.226', undefined, '方案一：收起显示项目预览') },
	      { value: 'minimal', label: t('ui.buttonItems.desktop.227', undefined, '方案二：收起仅显示展开手柄') },
	    ]

	    collapseStyleItems2.forEach(item => {
	      const radioWrap = document.createElement('label')
	      radioWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; padding: 4px 0;'

	      const radio = document.createElement('input')
	      radio.type = 'radio'
	      radio.name = 'collapse-style-desktop-2-' + button.id
	      radio.value = item.value
	      radio.checked = currentCollapseStyle2 === item.value
	      radio.style.cssText = 'cursor: pointer; accent-color: var(--b3-theme-primary);'
	      radio.addEventListener('change', () => {
	        if (radio.checked) {
	          button.collapseStyle = item.value as 'preview' | 'minimal'
	          window.dispatchEvent(new CustomEvent('collapse-style-saved'))
	        }
	      })

	      radioWrap.appendChild(radio)
	      radioWrap.appendChild(document.createTextNode(item.label))
	      collapseStyleConfigDiv2.appendChild(radioWrap)
	    })

		    authorToolField.appendChild(collapseStyleConfigDiv2)

		    // 前一篇/后一篇文档配置区（底部距离 + 滚动隐藏）
		    const docNavConfigDiv2 = document.createElement('div')
		    docNavConfigDiv2.id = 'doc-nav-config-desktop-2'
		    docNavConfigDiv2.style.cssText = 'display: none; flex-direction: column; gap: 8px; margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

		    // 底部距离
		    const docNavDistLabel2 = document.createElement('div')
		    docNavDistLabel2.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavDistLabel2.textContent = t('ui.buttonItems.desktop.228', undefined, '距离底部高度')
		    docNavConfigDiv2.appendChild(docNavDistLabel2)

		    const docNavDistRow2 = document.createElement('div')
		    docNavDistRow2.style.cssText = 'display: flex; align-items: center; gap: 12px;'

		    const docNavDistSlider2 = document.createElement('input')
		    docNavDistSlider2.type = 'range'
		    docNavDistSlider2.min = '0'
		    docNavDistSlider2.max = '200'
		    docNavDistSlider2.step = '1'
		    docNavDistSlider2.value = String(button.bottomDistance ?? 80)
		    docNavDistSlider2.style.cssText = 'flex: 1; accent-color: var(--b3-theme-primary);'

		    const docNavDistValue2 = document.createElement('span')
		    docNavDistValue2.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface-light); min-width: 40px; text-align: right;'
		    docNavDistValue2.textContent = (button.bottomDistance ?? 80) + 'px'

		    docNavDistSlider2.addEventListener('input', () => {
		      const val = parseInt(docNavDistSlider2.value)
		      button.bottomDistance = val
		      docNavDistValue2.textContent = val + 'px'
		      const navBar = document.getElementById('desktop-doc-nav-bar')
		      if (navBar) {
		        // 拖拽过的导航栏用 top 定位，必须先清掉 top，bottom 才会生效
		        navBar.style.top = 'auto'
		        navBar.style.bottom = val + 'px'
		      }
		    })

		    docNavDistRow2.appendChild(docNavDistSlider2)
		    docNavDistRow2.appendChild(docNavDistValue2)
		    docNavConfigDiv2.appendChild(docNavDistRow2)

		    const docNavDistHint2 = document.createElement('div')
		    docNavDistHint2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavDistHint2.textContent = t('ui.buttonItems.desktop.229', undefined, '💡 调整导航栏距离屏幕底部的距离（0~200px）')
		    docNavConfigDiv2.appendChild(docNavDistHint2)

		    // 滚动隐藏开关
		    const docNavAutoHideRow2 = document.createElement('div')
		    docNavAutoHideRow2.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavAutoHideLabel2 = document.createElement('label')
		    docNavAutoHideLabel2.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavAutoHideLabel2.textContent = t('ui.buttonItems.desktop.230', undefined, '滚动隐藏/显示')

		    const docNavAutoHideSwitch2 = document.createElement('input')
		    docNavAutoHideSwitch2.type = 'checkbox'
		    docNavAutoHideSwitch2.className = 'b3-switch'
		    docNavAutoHideSwitch2.checked = button.autoHideOnScroll ?? false

		    docNavAutoHideRow2.appendChild(docNavAutoHideLabel2)
		    docNavAutoHideRow2.appendChild(docNavAutoHideSwitch2)

		    const docNavAutoHideHint2 = document.createElement('div')
		    docNavAutoHideHint2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavAutoHideHint2.textContent = t('ui.buttonItems.desktop.231', undefined, '向上滚动：导航栏消失；向下滚动：导航栏重新出现')

		    docNavAutoHideSwitch2.onchange = () => {
		      button.autoHideOnScroll = docNavAutoHideSwitch2.checked
		    }

		    docNavConfigDiv2.appendChild(docNavAutoHideRow2)
		    docNavConfigDiv2.appendChild(docNavAutoHideHint2)

		    const docNavDraggableRow2 = document.createElement('div')
		    docNavDraggableRow2.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavDraggableLabel2 = document.createElement('label')
		    docNavDraggableLabel2.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavDraggableLabel2.textContent = t('ui.buttonItems.desktop.232a', undefined, '允许鼠标拖拽移动')

		    const docNavDraggableSwitch2 = document.createElement('input')
		    docNavDraggableSwitch2.type = 'checkbox'
		    docNavDraggableSwitch2.className = 'b3-switch'
		    docNavDraggableSwitch2.checked = button.docNavDraggable ?? true
		    docNavDraggableSwitch2.onchange = () => {
		      button.docNavDraggable = docNavDraggableSwitch2.checked
		    }

		    docNavDraggableRow2.appendChild(docNavDraggableLabel2)
		    docNavDraggableRow2.appendChild(docNavDraggableSwitch2)

		    const docNavDraggableHint2 = document.createElement('div')
		    docNavDraggableHint2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavDraggableHint2.textContent = t('ui.buttonItems.desktop.232b', undefined, '开启后可用鼠标移动导航栏；关闭后锁定当前位置')

		    docNavConfigDiv2.appendChild(docNavDraggableRow2)
		    docNavConfigDiv2.appendChild(docNavDraggableHint2)

		    const docNavReplaceTabRow2 = document.createElement('div')
		    docNavReplaceTabRow2.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 4px;'

		    const docNavReplaceTabLabel2 = document.createElement('label')
		    docNavReplaceTabLabel2.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
		    docNavReplaceTabLabel2.textContent = t('ui.buttonItems.desktop.123c', undefined, '替换当前页签')

		    const docNavReplaceTabSwitch2 = document.createElement('input')
		    docNavReplaceTabSwitch2.type = 'checkbox'
		    docNavReplaceTabSwitch2.className = 'b3-switch'
		    docNavReplaceTabSwitch2.checked = button.docNavReplaceTab ?? false
		    docNavReplaceTabSwitch2.onchange = () => {
		      button.docNavReplaceTab = docNavReplaceTabSwitch2.checked
		    }

		    docNavReplaceTabRow2.appendChild(docNavReplaceTabLabel2)
		    docNavReplaceTabRow2.appendChild(docNavReplaceTabSwitch2)

		    const docNavReplaceTabHint2 = document.createElement('div')
		    docNavReplaceTabHint2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
		    docNavReplaceTabHint2.textContent = t('ui.buttonItems.desktop.123d', undefined, '开启后点击上一篇/下一篇时，目标文档替换当前页签；关闭时新开页签（默认）')

		    docNavConfigDiv2.appendChild(docNavReplaceTabRow2)
		    docNavConfigDiv2.appendChild(docNavReplaceTabHint2)
		    authorToolField.appendChild(docNavConfigDiv2)

		    // 朗读按钮配置区（块菜单入口开关）
		    const ttsConfigDiv2 = createTtsBlockMenuConfig(button)
		    ttsConfigDiv2.id = 'tts-block-menu-config-desktop-2'
		    ttsConfigDiv2.style.cssText += ' margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'
		    authorToolField.appendChild(ttsConfigDiv2)

	    // 根据当前选择显示/隐藏配置区
    const updateVisibility = () => {
      const subtype = subtypeSelect.value
      ttsConfigDiv2.style.display = subtype === 'tts' ? 'flex' : 'none'
      if (subtype === 'open-doc') {
        docConfigDiv.style.display = 'flex'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'database') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'flex'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'diary' || subtype === 'diary-top' || subtype === 'diary-bottom') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'flex'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
        // 更新日记位置单选按钮状态
        const position = button.diaryPosition || 'bottom'
        if ((diaryPositionOptions as any).diaryTopRadio && (diaryPositionOptions as any).diaryBottomRadio) {
          // 使用 requestAnimationFrame 确保 DOM 更新
          requestAnimationFrame(() => {
            ;(diaryPositionOptions as any).diaryTopRadio.checked = (position === 'top')
            ;(diaryPositionOptions as any).diaryBottomRadio.checked = (position === 'bottom')

            // 强制触发重排
            void (diaryPositionOptions as any).diaryTopRadio.offsetWidth
            void (diaryPositionOptions as any).diaryBottomRadio.offsetWidth
          })
        }
      } else if (subtype === 'life-log') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'flex'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'popup-select') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'flex'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'button-sequence') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'flex'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'scroll-doc') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'flex'
        img2UploadConfigDiv.style.display = 'none'
      } else if (subtype === 'image-upload') {
        docConfigDiv.style.display = 'none'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'flex'
	      } else if (subtype === 'mobile-tabs' || subtype === 'mobile-outline' || subtype === 'doc-nav' || subtype === 'slide-comment' || subtype === 'tts' || subtype === 'clear-empty-blocks' || subtype === 'toggle-lock') {
	        docConfigDiv.style.display = 'none'
	        dbConfigDiv.style.display = 'none'
	        diaryConfigDiv.style.display = 'none'
	        lifeLogConfigDiv.style.display = 'none'
	        popupSelectConfigDiv.style.display = 'none'
	        buttonSequenceConfigDiv.style.display = 'none'
	        scrollDocConfigDiv.style.display = 'none'
	        img2UploadConfigDiv.style.display = 'none'
	        collapseStyleConfigDiv2.style.display = (subtype === 'mobile-tabs' || subtype === 'mobile-outline') ? 'flex' : 'none'
	        // 前一篇/后一篇：显示底部距离 + 滚动隐藏配置
	        docNavConfigDiv2.style.display = subtype === 'doc-nav' ? 'flex' : 'none'
	        // 沉浸阅读模式：显示/隐藏锁定图标自定义
	        const toggleExtras2 = form.querySelector('.toggle-lock-extras') as HTMLElement | null
	        if (toggleExtras2) toggleExtras2.style.display = (subtype === 'toggle-lock') ? '' : 'none'
	      } else {
        docConfigDiv.style.display = 'flex'
        dbConfigDiv.style.display = 'none'
        diaryConfigDiv.style.display = 'none'
        lifeLogConfigDiv.style.display = 'none'
        popupSelectConfigDiv.style.display = 'none'
        buttonSequenceConfigDiv.style.display = 'none'
        scrollDocConfigDiv.style.display = 'none'
        img2UploadConfigDiv.style.display = 'none'
      }
    }
    ;(subtypeSelect as any).refreshForm = updateVisibility
    updateVisibility()

	    form.appendChild(authorToolField)
	    // 沉浸阅读模式：额外显示锁定图标选择器（放在 authorToolField 内）
	    const toggleLockExtras2 = document.createElement('div')
	    toggleLockExtras2.className = 'toggle-lock-extras'
	    toggleLockExtras2.style.display = 'none'
	    const descTitle2 = document.createElement('div')
	    descTitle2.style.cssText = 'margin-top: 4px; font-size: 12px; font-weight: 600; color: var(--b3-theme-primary); margin-bottom: 6px;'
	    descTitle2.textContent = t('ui.buttonItems.desktop.232', undefined, '📋 功能说明')
	    toggleLockExtras2.appendChild(descTitle2)
	    const descBox2 = document.createElement('div')
	    descBox2.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); background: var(--b3-theme-primary-lightest); border: 1px solid var(--b3-theme-primary-light); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; line-height: 1.6;'
	    descBox2.innerHTML = t('ui.buttonItems.desktop.233', undefined, '🔒 <b>锁定文档</b>：防止误编辑，按钮显示锁定图标<br>🔓 <b>再次点击</b>：解锁文档，恢复编辑')
	    toggleLockExtras2.appendChild(descBox2)
	    toggleLockExtras2.appendChild(createDesktopIconField(t('ui.buttonItems.desktop.234', undefined, '🔒锁定图标'), button.lockIcon || '🔒', (v) => {
	      button.lockIcon = v
	    }, context.showIconPicker, button.iconSize))
	    authorToolField.appendChild(toggleLockExtras2)
	    ;(subtypeSelect as any).refreshForm?.()
	  }

	  form.appendChild(createDesktopIconField(t('ui.buttonItems.desktop.235', undefined, '图标'), button.icon, (v) => {
	    button.icon = v
	  }, context.showIconPicker, button.iconSize))
	  form.appendChild(createDesktopField(t('ui.buttonItems.desktop.iconSize', undefined, '图标大小'), button.iconSize.toString(), '18', (v) => { button.iconSize = parseInt(v) || 18 }, 'number'))
  form.appendChild(createDesktopField(t('ui.buttonItems.desktop.marginRight', undefined, '右边距'), button.marginRight.toString(), '8', (v) => { button.marginRight = parseInt(v) || 8 }, 'number'))
  // 排序显示将移动到设置末尾

  // 右上角提示开关
  const notificationItem = document.createElement('div')
  notificationItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

  const notificationLabel = document.createElement('label')
  notificationLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 120px;'
  notificationLabel.textContent = t('ui.buttonItems.desktop.236', undefined, '右上角提示')

  const notificationSwitch = document.createElement('input')
  notificationSwitch.type = 'checkbox'
  notificationSwitch.className = 'b3-switch'
  notificationSwitch.checked = button.showNotification
  notificationSwitch.onchange = () => { button.showNotification = notificationSwitch.checked }

  notificationItem.appendChild(notificationLabel)
  notificationItem.appendChild(notificationSwitch)

  // 开关组容器 - 带边框和淡蓝色背景
  const switchesContainer = document.createElement('div')
  switchesContainer.style.cssText = `
    border: 1px solid var(--b3-border-color);
    border-radius: 6px;
    padding: 10px 12px;
    margin: 8px 0;
    background: rgba(66, 133, 244, 0.08);
  `
  switchesContainer.appendChild(notificationItem)

  // 分隔线
  const divider = document.createElement('div')
  divider.style.cssText = 'height: 1px; background: var(--b3-border-color); margin: 10px 0;'
  switchesContainer.appendChild(divider)

  // 只显示名称开关
  const showNameItem = document.createElement('div')
  showNameItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

  const showNameLabel = document.createElement('label')
  showNameLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); min-width: 120px;'
  showNameLabel.textContent = t('ui.buttonItems.desktop.237', undefined, '只显示名称')

  const showNameSwitch = document.createElement('input')
  showNameSwitch.type = 'checkbox'
  showNameSwitch.className = 'b3-switch'
  showNameSwitch.checked = button.showName ?? false
  showNameSwitch.onchange = () => { button.showName = showNameSwitch.checked }

  showNameItem.appendChild(showNameLabel)
  showNameItem.appendChild(showNameSwitch)
  switchesContainer.appendChild(showNameItem)

  // 添加提示文字
  const showNameHint = document.createElement('div')
  showNameHint.style.cssText = 'font-size: 10px; color: var(--b3-theme-on-surface-light); margin-top: 6px;'
  showNameHint.textContent = t('ui.buttonItems.desktop.238', undefined, '💡关闭只显示图标；最多显示4个字（大小自适应）')
  switchesContainer.appendChild(showNameHint)
  form.appendChild(switchesContainer)

  // 在设置末尾添加排序显示（只读，排除扩展工具栏按钮）
  if (button.id !== 'overflow-button-mobile' && button.id !== 'overflow-button-desktop') {
    // 创建只读的排序显示（美化居中显示）
    const sortDisplayContainer2 = document.createElement('div')
    sortDisplayContainer2.style.cssText = `
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 12px;
      background: linear-gradient(135deg, rgba(156, 163, 175, 0.1), rgba(209, 213, 219, 0.1));
      border: 1px solid var(--b3-border-color);
      border-radius: 6px;
      margin: 12px 0 0 0;
    `
    
    const sortLabel2 = document.createElement('label')
    sortLabel2.style.cssText = `
      font-size: 13px;
      color: var(--b3-theme-on-surface);
      font-weight: 500;
      text-align: center;
      margin-bottom: 4px;
    `
    sortLabel2.textContent = t('ui.buttonItems.desktop.239', undefined, '📊 当前排序位置')
    sortDisplayContainer2.appendChild(sortLabel2)
    
    const sortValueDisplay2 = document.createElement('div')
    sortValueDisplay2.style.cssText = `
      font-size: 16px;
      font-weight: 600;
      color: var(--b3-theme-primary);
      text-align: center;
      background: var(--b3-theme-background);
      padding: 8px 16px;
      border-radius: 4px;
      border: 1px solid var(--b3-theme-primary);
    `
    sortValueDisplay2.textContent = button.sort.toString()
    sortDisplayContainer2.appendChild(sortValueDisplay2)
    
    const sortHint2 = document.createElement('div')
    sortHint2.style.cssText = `
      font-size: 11px;
      color: var(--b3-theme-on-surface-light);
      text-align: center;
      margin-top: 4px;
      display: none;
    `
    sortHint2.textContent = t('ui.buttonItems.desktop.240', undefined, '💡 拖动按钮调整位置，排序会自动更新')
    sortDisplayContainer2.appendChild(sortHint2)
    
    form.appendChild(sortDisplayContainer2)
  }
}
