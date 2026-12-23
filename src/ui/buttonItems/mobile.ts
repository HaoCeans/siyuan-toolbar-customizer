/**
 * 手机端按钮列表项模块
 * 负责创建和管理移动端的按钮配置界面
 */

import { logger } from '@/utils/logger'
import { t } from '../../i18n/runtime'
import { ButtonConfig, getButtonDisplayName } from '../../toolbarManager'
import { updateMaxVisibleTabs } from '../../ui/mobileTabs'
import { showClickSequenceSelector } from '../clickSequenceSelector'
import { showButtonSelector, ButtonInfo } from '../buttonSelector'
import {
  createInputField,
  createSelectField,
  createTextareaField,
  createSwitchField,
  createIconField,
  createLineNumberedTextarea,
  updateIconDisplay
} from '../fields'
import { showConfirmDialog as showConfirmDialogModal } from '../dialog'
import { showIconPicker as showIconPickerModal } from '../iconPicker'
import { createQuickNoteTargetDocIdField } from '../quickNoteDocIdField'
import { createTtsBlockMenuConfig } from './ttsBlockMenuConfig'
import { createImagePromptConfigField } from './imagePromptConfig'
import { showMessage } from 'siyuan'

/**
 * 手机端按钮上下文接口
 * 使用依赖注入模式，提供插件实例的方法访问
 */
export interface MobileButtonContext {
  isAuthorToolActivated: () => boolean
  showConfirmDialog: (message: string, confirmText?: string) => Promise<boolean>
  showIconPicker: (currentValue: string, onSelect: (icon: string) => void, iconSize?: number) => void
  showButtonIdPicker: (currentValue: string, onSelect: (result: ButtonInfo) => void) => void
  buttonConfigs: ButtonConfig[]
  mobileButtonConfigs: ButtonConfig[]
  recalculateOverflow: () => void
  saveData: (key: string, value: any) => Promise<void>
  // 透明度等需要影响运行时按钮点击闭包时，刷新工具栏以确保使用到最新配置
  updateMobileToolbar?: () => void
  mobileConfig: {
    enableTopToolbar?: boolean
    enableBottomToolbar?: boolean
    topToolbarRetryDelay?: number
    bottomToolbarRetryDelay?: number
    [key: string]: any
  }
}

/**
 * 创建手机端按钮列表项
 * @param button - 按钮配置对象
 * @param index - 按钮索引
 * @param renderList - 重新渲染列表的回调函数
 * @param configsArray - 按钮配置数组
 * @param context - 依赖注入的上下文对象
 * @returns 按钮列表项元素
 */
export function createMobileButtonItem(
  button: ButtonConfig,
  index: number,
  renderList: () => void,
  configsArray: ButtonConfig[],
  context: MobileButtonContext
): HTMLElement {
  const isOverflowButton = button.id === 'overflow-button-mobile'
  const item = document.createElement('div')
  item.dataset.buttonId = button.id  // 供 renderList 重建后定位并恢复展开状态
  // 扩展工具栏按钮使用特殊样式凸显
  if (isOverflowButton) {
    item.style.cssText = `
      border: 2px solid var(--b3-theme-primary);
      border-radius: 6px;
      padding: 12px;
      background: linear-gradient(135deg, rgba(66, 133, 244, 0.1), rgba(102, 126, 234, 0.08));
      box-shadow: 0 2px 8px rgba(66, 133, 244, 0.2);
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
      position: relative;
      transition: all 0.2s ease;
    `
	  }

	  let isExpanded = false

  // 触摸拖拽相关变量
  let touchStartY = 0
  let touchStartTime = 0
  let isDragging = false
  let longPressTimer: number | null = null
  let draggedElement: HTMLElement | null = null
  let placeholder: HTMLElement | null = null
  let initialTouchY = 0

  // 拖放目标高亮（ondragover/ondragleave/ondrop 绑在 item 上，因为拖到哪个卡片上方就高亮哪个）
  if (!isOverflowButton) {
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

    item.ondrop = (e) => {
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

        // 重新计算溢出层级
        context.recalculateOverflow()
        renderList()
      }
    }
  }

  // 移动端触摸拖拽事件（扩展工具栏按钮跳过）
  const handleTouchStart = (e: TouchEvent) => {
    // 扩展工具栏按钮不可拖动
    if (isOverflowButton) return
    // 如果已经在拖拽或展开状态，不响应
    if (isDragging || isExpanded) return

    const touch = e.touches[0]
    touchStartY = touch.clientY
    touchStartTime = Date.now()
    initialTouchY = touch.clientY

    // 长按检测
    longPressTimer = window.setTimeout(() => {
      const now = Date.now()
      if (now - touchStartTime >= 300 && !isDragging && !isExpanded) {
        // 开始拖拽
        isDragging = true
        draggedElement = item

        // 创建占位符
        placeholder = document.createElement('div')
        placeholder.style.cssText = `
          height: ${item.offsetHeight}px;
          border: 2px dashed var(--b3-theme-primary);
          border-radius: 6px;
          margin: 4px 0;
          background: var(--b3-theme-background);
          opacity: 0.5;
        `

        // 样式变化 - 使用 transform 和 will-change 优化性能
        item.style.willChange = 'transform, opacity'
        item.style.opacity = '0.8'
        item.style.transform = 'scale(1.05)'
        item.style.boxShadow = '0 8px 16px rgba(0,0,0,0.2)'
        item.style.zIndex = '1000'
        item.style.position = 'fixed'
        item.style.width = `${item.offsetWidth}px`
        item.style.left = `${item.getBoundingClientRect().left}px`
        item.style.top = `${touch.clientY - item.offsetHeight / 2}px`
        item.style.pointerEvents = 'none' // 避免干扰触摸检测

        // 插入占位符
        item.parentElement?.insertBefore(placeholder, item)

        // 震动反馈
        if (navigator.vibrate) {
          navigator.vibrate(50)
        }
      }
    }, 300)
  }

  const handleTouchMove = (e: TouchEvent) => {
    // 如果还没开始拖拽，但手指移动了超过10px，取消长按检测
    if (!isDragging) {
      const touch = e.touches[0]
      const deltaY = Math.abs(touch.clientY - initialTouchY)
      if (deltaY > 10 && longPressTimer) {
        clearTimeout(longPressTimer)
        longPressTimer = null
      }
      return
    }

    if (!draggedElement || !placeholder) return

    e.preventDefault()
    e.stopPropagation()
    const touch = e.touches[0]

    // 使用 transform 代替直接修改 top，性能更好
    const currentTop = touch.clientY - draggedElement.offsetHeight / 2
    const initialTop = parseFloat(draggedElement.style.top) || currentTop
    const deltaY = currentTop - initialTop
    draggedElement.style.transform = `scale(1.05) translateY(${deltaY}px)`

    // 节流：使用 requestAnimationFrame 优化重排
    requestAnimationFrame(() => {
      if (!draggedElement || !placeholder) return

      // 检测与其他项的位置关系
      const allItems = Array.from(item.parentElement?.children || []).filter(
        (el) => el !== draggedElement && el !== placeholder && el.hasAttribute('draggable')
      ) as HTMLElement[]

      let targetItem: HTMLElement | null = null
      let insertBefore = true

      for (const otherItem of allItems) {
        const rect = otherItem.getBoundingClientRect()
        const centerY = rect.top + rect.height / 2

        if (touch.clientY < centerY && touch.clientY > rect.top - 20) {
          targetItem = otherItem
          insertBefore = true
          break
        } else if (touch.clientY > centerY && touch.clientY < rect.bottom + 20) {
          targetItem = otherItem
          insertBefore = false
          break
        }
      }

      // 移动占位符
      if (targetItem && placeholder && placeholder.parentElement) {
        if (insertBefore) {
          targetItem.parentElement?.insertBefore(placeholder, targetItem)
        } else {
          targetItem.parentElement?.insertBefore(placeholder, targetItem.nextSibling)
        }
      }
    })
  }

  const handleTouchEnd = async (e: TouchEvent) => {
    // 清除长按定时器
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }

    // 如果没有在拖拽状态，直接返回
    if (!isDragging) {
      return
    }

    e.preventDefault()
    e.stopPropagation()

    isDragging = false

    if (draggedElement && placeholder) {
      // 计算新位置
      const allItems = Array.from(item.parentElement?.children || []).filter(
        (el) => el.hasAttribute('draggable')
      ) as HTMLElement[]

      const oldIndex = allItems.indexOf(draggedElement)

      // 插入到占位符位置
      placeholder.parentElement?.insertBefore(draggedElement, placeholder)
      placeholder.remove()

      // 恢复样式 - 使用 transition 实现平滑过渡
      draggedElement.style.transition = 'all 0.2s ease'
      draggedElement.style.willChange = 'auto'
      draggedElement.style.opacity = '1'
      draggedElement.style.transform = ''
      draggedElement.style.boxShadow = '0 1px 3px rgba(0,0,0,0.05)'
      draggedElement.style.zIndex = ''
      draggedElement.style.position = 'relative'
      draggedElement.style.width = ''
      draggedElement.style.left = ''
      draggedElement.style.top = ''
      draggedElement.style.pointerEvents = ''

      // 移除 transition
      setTimeout(() => {
        if (draggedElement) {
          draggedElement.style.transition = ''
        }
      }, 200)

      // 计算新的索引
      const newAllItems = Array.from(item.parentElement?.children || []).filter(
        (el) => el.hasAttribute('draggable')
      ) as HTMLElement[]
      const newIndex = newAllItems.indexOf(draggedElement)

      // 更新排序
      if (oldIndex !== newIndex && oldIndex !== -1 && newIndex !== -1) {
        const sortedButtons = [...configsArray].sort((a, b) => a.sort - b.sort)
        const [movedButton] = sortedButtons.splice(oldIndex, 1)
        sortedButtons.splice(newIndex, 0, movedButton)

        sortedButtons.forEach((btn, idx) => {
          btn.sort = idx + 1
        })

        // 保存配置到文件
        await context.saveData('mobileButtonConfigs', sortedButtons)

        // 重新计算溢出层级
        context.recalculateOverflow()
        renderList()
      }
    }

    draggedElement = null
    placeholder = null
    touchStartY = 0
    touchStartTime = 0
    initialTouchY = 0
  }

  const header = document.createElement('div')
  header.style.cssText = 'display: flex; align-items: center; gap: 10px; cursor: pointer;'

  const dragHandle = document.createElement('span')
  dragHandle.textContent = '⋮⋮'
  dragHandle.style.cssText = `
    font-size: 18px;
    color: var(--b3-theme-on-surface-light);
    cursor: move;
    touch-action: none;
    padding: 4px 2px;
    border-radius: 4px;
    transition: background 0.15s ease, color 0.15s ease;
  `
  dragHandle.title = t('ui.buttonItems.mobile.1', undefined, '长按拖动排序')

  // 手机端拖拽手柄触感反馈：触摸时立即变色，让用户知道"这个可以交互"
  // 用 pointerdown 覆盖 touch 和 mouse 两种场景
  let touchActive = false
  dragHandle.addEventListener('pointerdown', () => {
    touchActive = true
    dragHandle.style.background = 'var(--b3-theme-primary-lightest)'
    dragHandle.style.color = 'var(--b3-theme-primary)'
  })
  dragHandle.addEventListener('pointerup', () => {
    touchActive = false
    dragHandle.style.background = 'transparent'
    dragHandle.style.color = 'var(--b3-theme-on-surface-light)'
  })
  dragHandle.addEventListener('pointercancel', () => {
    touchActive = false
    dragHandle.style.background = 'transparent'
    dragHandle.style.color = 'var(--b3-theme-on-surface-light)'
  })

  // 桌面端拖拽：只有拖拽手柄可发起拖拽（扩展工具栏不可拖动）
  if (!isOverflowButton) {
    dragHandle.draggable = true
    dragHandle.ondragstart = (e) => {
      e.dataTransfer!.effectAllowed = 'move'
      e.dataTransfer!.setData('text/plain', index.toString())
      item.style.opacity = '0.4'
    }
  }

  // 触摸事件绑在拖拽手柄上，非手柄区域不响应
  dragHandle.addEventListener('touchstart', handleTouchStart, { passive: true })
  dragHandle.addEventListener('touchmove', handleTouchMove, { passive: false })
  dragHandle.addEventListener('touchend', handleTouchEnd)
  dragHandle.addEventListener('touchcancel', handleTouchEnd)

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

  const infoDiv = document.createElement('div')
  infoDiv.style.cssText = 'flex: 1; min-width: 0;'
  const typeLabels: Record<string, string> = {
    'builtin': t('ui.buttonItems.mobile.2', undefined, '①思源内置功能【简单】'),
    'template': t('ui.buttonItems.mobile.3', undefined, '②手写模板插入【简单】'),
    'shortcut': t('ui.buttonItems.mobile.4', undefined, '③电脑端快捷键【简单】'),
    'quick-note': t('ui.buttonItems.mobile.5', undefined, '④一键记事弹窗【简单】'),
    'click-sequence': t('ui.buttonItems.mobile.6', undefined, '⑤自动化模拟点击【难】'),
    'author-tool': t('ui.buttonItems.mobile.7', undefined, '⑥鲸鱼定制工具箱')
  }
  const typeLabel = (button.id === 'overflow-button-mobile') ? t('ui.buttonItems.mobile.8', undefined, '扩展工具栏') : (typeLabels[button.type] || button.type)

  // 获取溢出层级信息
  const overflowLevel = button.overflowLevel ?? 0
  const overflowBtn = context.mobileButtonConfigs.find(btn => btn.id === 'overflow-button-mobile')
  const isOverflowEnabled = overflowBtn?.enabled !== false
  const overflowLayers = (overflowBtn?.layers || 1)

  // 只有在扩展工具栏启用时才显示层级信息
  let levelLabel = ''
  if (isOverflowEnabled && overflowLevel > 0) {
    levelLabel = `<span style="color: var(--b3-theme-primary); font-weight: 600;">${t('ui.buttonItems.mobile.overflowLevel', { level: overflowLevel }, '第{level}层')}</span>`
  } else if (isOverflowEnabled && overflowLevel === 0) {
    levelLabel = `<span style="color: #22c55e; font-weight: 600;">${t('ui.buttonItems.mobile.commonLevel', undefined, ' · 常见')}</span>`
  }

  const isAuthorTool = button.type === 'author-tool'
  const typeStyle = isAuthorTool
    ? 'font-size: 11px; color: #a855f7; font-weight: 600;'
    : 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
  infoDiv.innerHTML = `
    <div style="font-weight: 500; font-size: 14px; color: var(--b3-theme-on-background); margin-bottom: 4px;">${getButtonDisplayName(button)}</div>
    <div style="${typeStyle}">
      ${typeLabel}${levelLabel}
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
  deleteBtn.textContent = t('ui.buttonItems.mobile.9', undefined, '删除')
  deleteBtn.style.cssText = `
    padding: 4px 10px;
    font-size: 12px;
    color: var(--b3-card-error-color);
    flex-shrink: 0;
    border-radius: 4px;
  `
  deleteBtn.onclick = async (e) => {
    e.stopPropagation()
    if (await context.showConfirmDialog(t('ui.buttonItems.mobile.deleteConfirm', { buttonName: getButtonDisplayName(button) }, '确定删除"{buttonName}"？'), t('dialog.delete', undefined, '删除'))) {
      // 从配置数组中删除
      const realIndex = configsArray.findIndex(btn => btn.id === button.id)
      if (realIndex !== -1) {
        configsArray.splice(realIndex, 1)
        // 确保排序值连续
        configsArray.sort((a, b) => a.sort - b.sort).forEach((btn, idx) => {
          btn.sort = idx + 1
        })
        // 重新计算溢出层级
        context.recalculateOverflow()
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
  enabledToggle.title = button.enabled !== false ? t('ui.buttonItems.mobile.10', undefined, '点击禁用按钮') : t('ui.buttonItems.mobile.11', undefined, '点击启用按钮')
  enabledToggle.onclick = (e) => {
    e.stopPropagation()
    button.enabled = enabledToggle.checked
    enabledToggle.title = enabledToggle.checked ? t('ui.buttonItems.mobile.12', undefined, '点击禁用按钮') : t('ui.buttonItems.mobile.13', undefined, '点击启用按钮')
    // 更新按钮项的透明度
    item.style.opacity = enabledToggle.checked ? '1' : '0.5'
    // 重新计算溢出层级（启用/禁用会影响按钮是否显示）
    context.recalculateOverflow()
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

  const editForm = document.createElement('div')
  editForm.style.cssText = `
    display: none;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--b3-border-color);
    gap: 10px;
    flex-direction: column;
  `

  // 名称输入框 - 需要保存引用以便在选择按钮时更新
  const nameField = createInputField(t('ui.buttonItems.mobile.name', undefined, '名称'), button.name, t('ui.buttonItems.mobile.namePlaceholder', undefined, '按钮显示名称'), (v) => {
    button.name = v
    infoDiv.querySelector('div:first-child')!.textContent = v
  })
  editForm.appendChild(nameField)
  const nameInput = nameField.querySelector('input') as HTMLInputElement

  // 扩展工具栏按钮：添加层数配置，跳过类型选择
  if (isOverflowButton) {
    // 层数设置容器（凸显样式）
    const layersContainer = document.createElement('div')
    layersContainer.style.cssText = `
      padding: 12px;
      border: 2px solid var(--b3-theme-primary);
      border-radius: 6px;
      background: linear-gradient(135deg, rgba(66, 133, 244, 0.1), rgba(102, 126, 234, 0.08));
    `

    // 层数输入
    const layersField = createInputField(t('ui.buttonItems.mobile.overflowLayers', undefined, '扩展工具栏层数'), (button.layers || 1).toString(), t('ui.buttonItems.mobile.overflowLayersPlaceholder', undefined, '1-5层，点击后弹出对应层数的工具栏'), (v) => {
      let num = parseInt(v) || 1
      if (num < 1) num = 1
      if (num > 5) num = 5
      button.layers = num
      // 重新计算溢出层级
      context.recalculateOverflow()
      renderList()
    }, 'number')
    layersField.querySelector('input')!.min = '1'
    layersField.querySelector('input')!.max = '5'
    layersContainer.appendChild(layersField)

    // 打开动态动画开关
    const animRow = document.createElement('div')
    animRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px;'
    const animLabel = document.createElement('span')
    animLabel.textContent = t('ui.buttonItems.mobile.14', undefined, '打开动态动画')
    animLabel.style.cssText = 'font-size: 13px; font-weight: 600;'
    const animToggle = document.createElement('input')
    animToggle.type = 'checkbox'
    animToggle.className = 'b3-switch'
    animToggle.checked = button.overflowAnimation !== false  // 默认开启
    animToggle.onchange = async () => {
      button.overflowAnimation = animToggle.checked
      await context.saveData('mobileButtonConfigs', context.buttonConfigs)
    }
    animRow.appendChild(animLabel)
    animRow.appendChild(animToggle)
    layersContainer.appendChild(animRow)

    // 说明文字
    const descDiv = document.createElement('div')
    descDiv.style.cssText = `
      margin-top: 10px;
      padding: 10px;
      background: var(--b3-theme-background);
      border-radius: 4px;
      font-size: 12px;
      line-height: 1.6;
      color: var(--b3-theme-on-surface);
    `
    descDiv.innerHTML = t('ui.buttonItems.mobile.overflowHelp', undefined, `
      <div style="font-weight: 600; margin-bottom: 6px; color: var(--b3-theme-primary);">💡 扩展工具栏说明</div>
      <div>• <strong>关闭按钮</strong>：只显示思源默认工具栏</div>
      <div>• <strong>开启按钮</strong>：工具栏第一位显示"⋯"按钮</div>
      <div>• <strong>点击"⋯"</strong>：弹出扩展工具栏</div>
      <div style="margin-top: 4px;">📊 <strong>层数设置</strong>：1层=1个工具栏，最多5层</div>
    `)
    layersContainer.appendChild(descDiv)

    editForm.appendChild(layersContainer)
  } else {
    // 类型选择 - 普通按钮显示
    const typeOptions = [
      { value: 'builtin', label: t('ui.buttonItems.mobile.15', undefined, '①思源内置功能【简单】') },
      { value: 'template', label: t('ui.buttonItems.mobile.16', undefined, '②手写模板插入【简单】') },
      { value: 'shortcut', label: t('ui.buttonItems.mobile.17', undefined, '③电脑端快捷键【简单】') },
      { value: 'quick-note', label: t('ui.buttonItems.mobile.18', undefined, '④一键记事弹窗【简单】') },
      { value: 'click-sequence', label: t('ui.buttonItems.mobile.19', undefined, '⑤自动化模拟点击【难】') }
    ]
    if (context.isAuthorToolActivated()) {
      typeOptions.push(
        { value: 'author-tool', label: t('ui.buttonItems.mobile.20', undefined, '⑥鲸鱼定制工具箱') }
      )
    } else {
      typeOptions.push(
        { value: 'author-tool', label: t('ui.buttonItems.mobile.21', undefined, '⑥鲸鱼定制工具箱（跳转激活）') }
      )
    }
    const typeField = createSelectField(t('ui.buttonItems.mobile.selectFunction', undefined, '选择功能'), button.type, typeOptions, (v) => {
      // 如果选择的是鲸鱼定制工具箱但未激活，跳转到激活区域
      if (v === 'author-tool' && !context.isAuthorToolActivated()) {
        // 恢复之前的选择
        const selectElement = typeField.querySelector('select') as HTMLSelectElement
        if (selectElement) {
          selectElement.value = button.type || 'builtin'
        }
        // 未激活提示（避免静默回弹让用户以为"点了没反应"）
        showMessage(t('notification.activationRequired', undefined, '🔒 此功能需激活，请在「插件设置 → 激活与权益」中激活'), 2500, 'error')
        // 跳转到激活区域
        setTimeout(() => {
          const activationElement = document.getElementById('whale-toolbox-activation-mobile')
          if (activationElement) {
            activationElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
          } else {
            logger.warn('[Mobile Debug] whale-toolbox-activation-mobile not found!')
          }
        }, 100)
        return
      }
      button.type = v as any
      updateTypeFields()
    })

    // 给未激活的鲸鱼定制工具箱选项添加特殊样式
    if (!context.isAuthorToolActivated()) {
      const selectElement = typeField.querySelector('select') as HTMLSelectElement
      if (selectElement) {
        const options = selectElement.querySelectorAll('option')
        options.forEach(option => {
          if (option.value === 'author-tool') {
            option.style.cssText = 'background-color: rgba(139, 92, 246, 0.15); color: #8b5cf6; font-style: italic;'
          }
        })
      }
    }

    editForm.appendChild(typeField)
  }

  // 类型相关字段的容器（扩展工具栏按钮不显示）
  const typeFieldsContainer = document.createElement('div')
  typeFieldsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 10px;'
  if (!isOverflowButton) {
    editForm.appendChild(typeFieldsContainer)
  }

  // 更新类型相关字段的函数
  const updateTypeFields = () => {
    typeFieldsContainer.innerHTML = ''
    if (button.type === 'builtin') {
      // 按钮选择器字段（带选择按钮）
      const builtinContainer = document.createElement('div')
      builtinContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

      const label = document.createElement('label')
      label.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface);'
      label.textContent = t('ui.buttonItems.mobile.22', undefined, '按钮选择器')

      const inputWrapper = document.createElement('div')
      inputWrapper.style.cssText = 'display: flex; gap: 8px; align-items: center;'

      const input = document.createElement('input')
      input.type = 'text'
      input.value = button.builtinId || ''
      input.placeholder = t('ui.buttonItems.mobile.23', undefined, '选择或输入按钮ID')
      input.className = 'b3-text-field'
      input.style.cssText = 'flex: 1;'

      const selectBtn = document.createElement('button')
      selectBtn.className = 'b3-button b3-button--outline'
      selectBtn.textContent = t('ui.buttonItems.mobile.24', undefined, '选择')
      selectBtn.style.cssText = 'padding: 6px 12px; font-size: 13px; flex-shrink: 0; white-space: nowrap;'

      input.oninput = () => {
        button.builtinId = input.value
      }

      selectBtn.onclick = () => {
        context.showButtonIdPicker(input.value, (result) => {
          input.value = result.id
          button.builtinId = result.id
          button.icon = result.icon

          // Selector labels are localized UI text, not stable configuration defaults.
          // Preserve an existing user name; only seed an empty name canonically.
          if (!button.name.trim()) {
            button.name = result.fallbackName
            // Arbitrary user-created IDs are not covered by the current nameKey
            // resolver, so attaching the selector key would not localize them.
            delete button.nameKey
          }

          // 更新显示
          infoDiv.querySelector('div:first-child')!.textContent = getButtonDisplayName(button)
          updateIconDisplay(iconSpan, result.icon)
          // 同步更新名称和图标输入框
          if (nameInput) nameInput.value = button.name
          if (iconInput) iconInput.value = result.icon
          if (iconPreview) updateIconDisplay(iconPreview, result.icon)
        })
      }

      inputWrapper.appendChild(input)
      inputWrapper.appendChild(selectBtn)
      builtinContainer.appendChild(label)
      builtinContainer.appendChild(inputWrapper)
      typeFieldsContainer.appendChild(builtinContainer)
    } else if (button.type === 'template') {
      const templateContainer = document.createElement('div')
      templateContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

      const textarea = createTextareaField(t('ui.buttonItems.mobile.templateContent', undefined, '模板内容'), button.template || '', t('ui.buttonItems.mobile.templatePlaceholder', undefined, '插入的文本'), (v) => { button.template = v })
      templateContainer.appendChild(textarea)

      // 添加变量说明
      const hint = document.createElement('div')
      hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px;'
      hint.innerHTML = t('ui.buttonItems.mobile.templateVariablesHelp', undefined, `
        <div style="font-weight: 500; margin-bottom: 6px;">💡 支持的模板变量：</div>
        <div style="display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; font-family: monospace; font-size: 10px;">
          <code>{{date}}</code><span>日期 (2026-01-18)</span>
          <code>{{time}}</code><span>时间 (14:30:45)</span>
          <code>{{datetime}}</code><span>日期时间</span>
          <code>{{year}}</code><span>年份 (2026)</span>
          <code>{{month}}</code><span>月份 (01)</span>
          <code>{{day}}</code><span>日 (18)</span>
          <code>{{hour}}</code><span>小时 (14)</span>
          <code>{{minute}}</code><span>分钟 (30)</span>
          <code>{{second}}</code><span>秒 (45)</span>
          <code>{{week}}</code><span>星期几</span>
          <code>{{timestamp}}</code><span>Unix时间戳 (毫秒)</span>
          <code>{{newline}}</code><span>换行符</span>
        </div>
      `)
      templateContainer.appendChild(hint)
      
      // 笔记本ID配置（可选）
      const notebookIdLabel = document.createElement('label')
      notebookIdLabel.textContent = t('ui.buttonItems.mobile.25', undefined, '📚 追加到每日笔记（可选）')
      notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
      templateContainer.appendChild(notebookIdLabel)
      
      const notebookIdInput = document.createElement('input')
      notebookIdInput.type = 'text'
      notebookIdInput.className = 'b3-text-field'
      notebookIdInput.placeholder = t('ui.buttonItems.mobile.26', undefined, '笔记本ID，留空则在当前编辑器插入')
      notebookIdInput.value = button.templateNotebookId || ''
      notebookIdInput.style.cssText = 'font-size: 13px;'
      notebookIdInput.onchange = () => { button.templateNotebookId = notebookIdInput.value }
      templateContainer.appendChild(notebookIdInput)
      
      const notebookIdHint = document.createElement('div')
      notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
      notebookIdHint.textContent = t('ui.buttonItems.mobile.27', undefined, '💡 填写笔记本ID后，点击按钮将直接追加到该笔记本的每日笔记')
      templateContainer.appendChild(notebookIdHint)

      // 写入位置：默认追加到日记末尾，开关打开则插到日记最前面
      templateContainer.appendChild(createSwitchField(
        t('ui.buttonItems.templateDailyNoteTop', undefined, '⬆️ 追加到每日笔记顶部（关闭＝追加到末尾）'),
        button.templateDailyNotePosition === 'top',
        (value) => { button.templateDailyNotePosition = value ? 'top' : 'bottom' },
      ))

      // 显示在右键菜单开关
      const contextMenuItem = document.createElement('div')
      contextMenuItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px;'
      const contextMenuLabel = document.createElement('label')
      contextMenuLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface);'
      contextMenuLabel.textContent = t('ui.buttonItems.mobile.28', undefined, '📋 显示在文本右键菜单')
      const contextMenuSwitch = document.createElement('input')
      contextMenuSwitch.type = 'checkbox'
      contextMenuSwitch.className = 'b3-switch'
      contextMenuSwitch.checked = button.showInContextMenu ?? false
      contextMenuSwitch.onchange = () => { button.showInContextMenu = contextMenuSwitch.checked }
      contextMenuItem.appendChild(contextMenuLabel)
      contextMenuItem.appendChild(contextMenuSwitch)
      templateContainer.appendChild(contextMenuItem)

      typeFieldsContainer.appendChild(templateContainer)
    } else if (button.type === 'click-sequence') {
      // 点击序列配置
      const clickSequenceContainer = document.createElement('div')
      clickSequenceContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

      // 标签行容器（包含标签和选择按钮）
      const labelRow = document.createElement('div')
      labelRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px;'

      const label = document.createElement('label')
      label.textContent = t('ui.buttonItems.mobile.29', undefined, '点击序列（每行一个选择器）')
      label.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface);'
      labelRow.appendChild(label)

      // 预设按钮
      const presetBtn = document.createElement('button')
      presetBtn.className = 'b3-button b3-button--outline'
      presetBtn.textContent = t('ui.buttonItems.mobile.30', undefined, '选择模板')
      presetBtn.style.cssText = 'padding: 4px 12px; font-size: 12px; white-space: nowrap;'
      presetBtn.onclick = () => {
        // 根据配置数组判断当前是手机配置还是电脑配置区域
        const isMobileConfig = configsArray === context.mobileButtonConfigs
        showClickSequenceSelector({
          platform: isMobileConfig ? 'mobile' : 'desktop',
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

      clickSequenceContainer.appendChild(labelRow)

      // 创建带行号的 textarea
      const textareaContainer = createLineNumberedTextarea(
        button.clickSequence?.join('\n') || '',
        (value) => {
          button.clickSequence = value.split('\n').filter(line => line.trim())
        }
      )
      clickSequenceContainer.appendChild(textareaContainer)

      const hint = document.createElement('div')
      hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding-left: 4px;'
      hint.innerHTML = t('ui.buttonItems.mobile.clickSequenceHelp')

      clickSequenceContainer.appendChild(hint)

      typeFieldsContainer.appendChild(clickSequenceContainer)
    } else if (button.type === 'shortcut') {
      // 快捷键配置
      const shortcutContainer = document.createElement('div')
      shortcutContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'

      const inputField = createInputField(t('ui.buttonItems.mobile.shortcutCombination', undefined, '快捷键组合'), button.shortcutKey || '', t('ui.buttonItems.mobile.shortcutPlaceholder', undefined, '快捷键格式：Alt+5 / Ctrl+B等'), (v) => { button.shortcutKey = v })
      inputField.querySelector('input')!.style.fontFamily = 'monospace'
      shortcutContainer.appendChild(inputField)

      // 添加快捷键提示
      const hint = document.createElement('div')
      hint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); padding: 8px; background: var(--b3-theme-surface); border-radius: 4px; overflow-x: auto;'
      hint.innerHTML = t('ui.buttonItems.mobile.shortcutHelp', undefined, `
        <table style="width: 100%; border-collapse: collapse; font-family: monospace;">
          <tr><td>💡更多快捷键，请查看：思源桌面端➡设置➡快捷键</td></tr>
          <tr><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">快捷键</th><th style="padding: 4px; text-align: left; border-bottom: 1px solid var(--b3-theme-border);">功能</th></tr>
          <tr><td><code>Alt+5</code></td><td>打开日记</td></tr>
          <tr><td><code>Alt+P</code></td><td>打开设置</td></tr>
          <tr><td><code>Alt+Shift+P</code></td><td>命令面板</td></tr>
          <tr><td><code>Ctrl+P</code></td><td>全局搜索</td></tr>
          <tr><td><code>Ctrl+F</code></td><td>当前文档搜索</td></tr>
          <tr><td><code>Ctrl+H</code></td><td>替换</td></tr>
          <tr><td><code>Ctrl+N</code></td><td>新建文档</td></tr>
          <tr><td><code>Alt+1</code></td><td>文件树</td></tr>
          <tr><td><code>Alt+2</code></td><td>大纲</td></tr>
          <tr><td><code>Alt+3</code></td><td>书签</td></tr>
          <tr><td><code>Alt+4</code></td><td>标签</td></tr>
          <tr><td><code>Alt+7</code></td><td>反向链接</td></tr>
          <tr><td><code>Ctrl+W</code></td><td>关闭标签页</td></tr>
        </table>
      `)

      shortcutContainer.appendChild(hint)
      typeFieldsContainer.appendChild(shortcutContainer)
    } else if (button.type === 'author-tool') {
      // 鲸鱼定制工具箱配置
      const authorToolContainer = document.createElement('div')
      authorToolContainer.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 12px; background: linear-gradient(135deg, rgba(139, 92, 246, 0.1), rgba(59, 130, 246, 0.08)); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 6px;'

      const header = document.createElement('div')
      header.style.cssText = 'display: flex; align-items: center; gap: 8px;'
      header.innerHTML = t('ui.buttonItems.mobile.31', undefined, '<span style="font-size: 16px;">🔐</span><span style="font-weight: 600; color: #8b5cf6;">鲸鱼定制工具箱配置</span>')
      authorToolContainer.appendChild(header)

      const desc = document.createElement('div')
      desc.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface-light);'
      desc.textContent = t('ui.buttonItems.mobile.32', undefined, '选择功能类型并配置相关参数。')
      authorToolContainer.appendChild(desc)

      // 子类型选择
      const subtypeLabel = document.createElement('label')
      subtypeLabel.textContent = t('ui.buttonItems.mobile.33', undefined, '功能类型')
      subtypeLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
      authorToolContainer.appendChild(subtypeLabel)

      const subtypeSelect = document.createElement('select')
      subtypeSelect.className = 'b3-text-field'
      subtypeSelect.id = `subtype-select-${button.id}` // 添加唯一ID
      subtypeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
      const currentSubtype = button.authorToolSubtype || 'button-sequence'
      subtypeSelect.innerHTML = `
        <option value="button-sequence" ${currentSubtype === 'button-sequence' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeButtonSequence', undefined, '① 连续点击自定义按钮')}</option>
        <option value="open-doc" ${currentSubtype === 'open-doc' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeOpenDoc', undefined, '② 打开指定ID块')}</option>
        <option value="database" ${currentSubtype === 'database' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeDatabase', undefined, '③ 数据库悬浮弹窗')}</option>
        <option value="diary" ${currentSubtype === 'diary' || currentSubtype === 'diary-top' || currentSubtype === 'diary-bottom' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeDiary', undefined, '④ 日记顶部或底部')}</option>
        <option value="life-log" ${currentSubtype === 'life-log' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeLifeLog', undefined, '⑤ 叶归LifeLog适配')}</option>
        <option value="popup-select" ${currentSubtype === 'popup-select' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypePopupSelect', undefined, '⑥ 弹窗框模板选择')}</option>
        <option value="scroll-doc" ${currentSubtype === 'scroll-doc' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeScrollDoc', undefined, '⑦ 滚动文档顶部或底部')}</option>
        <option value="image-upload" ${currentSubtype === 'image-upload' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeImageUpload', undefined, '⑧ 图片快捷导入')}</option>
        <option value="mobile-tabs" ${currentSubtype === 'mobile-tabs' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeMobileTabs', undefined, '⑨ 悬浮标签页Tab')}</option>
        <option value="mobile-outline" ${currentSubtype === 'mobile-outline' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeMobileOutline', undefined, '⑩ 悬浮大纲')}</option>
        <option value="doc-nav" ${currentSubtype === 'doc-nav' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeDocNav', undefined, '⑪ 前一篇/后一篇文档')}</option>
        <option value="slide-comment" ${currentSubtype === 'slide-comment' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeSlideComment', undefined, '⑫ 滑动快速批注')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.mobile.freeTrialSuffix', undefined, '（免费试用）')}</option>
        <option value="tts" ${currentSubtype === 'tts' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeTts', undefined, '⑬ 文档朗读')}</option>
        <option value="clear-empty-blocks" ${currentSubtype === 'clear-empty-blocks' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeClearEmptyBlocks', undefined, '⑭ 一键清理空块')}</option>
        <option value="toggle-lock" ${currentSubtype === 'toggle-lock' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeToggleLock', undefined, '⑮ 沉浸阅读模式')}${context.isAuthorToolActivated() ? '' : t('ui.buttonItems.mobile.freeTrialSuffix', undefined, '（免费试用）')}</option>
        <option value="quick-attach" ${currentSubtype === 'quick-attach' ? 'selected' : ''}>${t('ui.buttonItems.mobile.subtypeQuickAttach', undefined, '⑯ 快速添加附件')}</option>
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
      authorToolContainer.appendChild(subtypeSelect)

      // 打开指定ID块配置区
      const docConfigDiv = document.createElement('div')
      docConfigDiv.id = 'open-doc-config-mobile'

      docConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.targetBlockId', undefined, '📱 目标块ID'), button.mobileTargetDocId || '', t('ui.buttonItems.mobile.targetBlockIdPlaceholder', undefined, '如: 20251215234003-j3i7wjc 或 20251215234003-j3i7wjc-a1b2c3'), (v) => { button.mobileTargetDocId = v }))

      // 添加提示
      const docHint = document.createElement('div')
      docHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light); margin-top: 4px;'
      docHint.textContent = t('ui.buttonItems.mobile.34', undefined, '💡 支持文档ID（打开文档）或块ID（打开文档并定位到该块）')
      docConfigDiv.appendChild(docHint)

      authorToolContainer.appendChild(docConfigDiv)

      // 数据库悬浮弹窗配置区
      const dbConfigDiv = document.createElement('div')
      dbConfigDiv.id = 'db-config-mobile'
      dbConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      // 数据库块ID
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.databaseBlockId', undefined, '数据库块ID'), button.dbBlockId || '', t('ui.buttonItems.mobile.exampleBlockId', undefined, '如: 20251215234003-j3i7wjc'), (v) => { button.dbBlockId = v }))

      // 数据库ID
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.databaseIdOptional', undefined, '数据库ID（可选）'), button.dbId || '', t('ui.buttonItems.mobile.exampleDatabaseId', undefined, '如: 20251215234003-4kzcfp3'), (v) => { button.dbId = v }))

      // 视图名称
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.viewName', undefined, '视图名称'), button.viewName || '', t('ui.buttonItems.mobile.exampleViewName', undefined, '如: 今日DO表格'), (v) => { button.viewName = v }))

      // 主键列
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.primaryKeyColumn', undefined, '主键列名称'), button.primaryKeyColumn || 'DO', t('ui.buttonItems.mobile.exampleDo', undefined, '如: DO'), (v) => { button.primaryKeyColumn = v }))

      // 起始时间
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.startTime', undefined, '起始时间'), button.startTimeStr || 'now', t('ui.buttonItems.mobile.startTimePlaceholder', undefined, 'now 或 HH:MM'), (v) => { button.startTimeStr = v }))

      // 行间额外分钟
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.extraMinutes', undefined, '行间额外分钟数'), (button.extraMinutes ?? 20).toString(), t('ui.buttonItems.mobile.example20', undefined, '如: 20'), (v) => { button.extraMinutes = parseInt(v) || 20 }, 'number'))

      // 最大显示行数
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.maxRows', undefined, '最大显示行数'), (button.maxRows ?? 5).toString(), t('ui.buttonItems.mobile.example5', undefined, '如: 5'), (v) => { button.maxRows = parseInt(v) || 5 }, 'number'))

      // 显示模式
      const displayModeLabel = document.createElement('label')
      displayModeLabel.textContent = t('ui.buttonItems.mobile.35', undefined, '显示模式')
      displayModeLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
      dbConfigDiv.appendChild(displayModeLabel)

      const displayModeSelect = document.createElement('select')
      displayModeSelect.className = 'b3-text-field'
      displayModeSelect.style.cssText = 'font-size: 13px; padding: 8px;'
      const currentDisplayMode = button.dbDisplayMode || 'cards'
      displayModeSelect.innerHTML = `
        <option value="cards" ${currentDisplayMode === 'cards' ? 'selected' : ''}>${t('ui.buttonItems.mobile.cardsMode', undefined, '卡片模式')}</option>
        <option value="table" ${currentDisplayMode === 'table' ? 'selected' : ''}>${t('ui.buttonItems.mobile.tableMode', undefined, '表格模式')}</option>
      `
      displayModeSelect.onchange = () => {
        button.dbDisplayMode = displayModeSelect.value as 'cards' | 'table'
        // 切换卡片模式配置显示
        const cardConfigDiv = document.getElementById(`card-mode-config-${button.id}`)
        if (cardConfigDiv) {
          cardConfigDiv.style.display = displayModeSelect.value === 'cards' ? 'flex' : 'none'
        }
      }
      dbConfigDiv.appendChild(displayModeSelect)

      // 卡片模式配置（仅卡片模式显示）
      const cardConfigDivMobile = document.createElement('div')
      cardConfigDivMobile.id = `card-mode-config-${button.id}`
      cardConfigDivMobile.style.cssText = 'display: flex; flex-direction: column; gap: 8px; margin-top: 8px;'
      if (currentDisplayMode !== 'cards') {
        cardConfigDivMobile.style.display = 'none'
      }

      // 容器高度
      const containerHeightLabel = document.createElement('label')
      containerHeightLabel.textContent = t('ui.buttonItems.mobile.36', undefined, '容器高度（卡片模式）')
      containerHeightLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
      cardConfigDivMobile.appendChild(containerHeightLabel)

      const containerHeightInput = document.createElement('input')
      containerHeightInput.type = 'text'
      containerHeightInput.className = 'b3-text-field'
      containerHeightInput.placeholder = t('ui.buttonItems.mobile.37', undefined, '如: 700px（留空自动适应）')
      containerHeightInput.value = button.cardContainerHeight || ''
      containerHeightInput.style.cssText = 'font-size: 13px;'
      containerHeightInput.onchange = () => { button.cardContainerHeight = containerHeightInput.value }
      cardConfigDivMobile.appendChild(containerHeightInput)

      // 可滚动容器最大高度
      const scrollMaxHeightLabel = document.createElement('label')
      scrollMaxHeightLabel.textContent = t('ui.buttonItems.mobile.38', undefined, '可滚动容器最大高度（卡片模式）')
      scrollMaxHeightLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
      cardConfigDivMobile.appendChild(scrollMaxHeightLabel)

      const scrollMaxHeightInput = document.createElement('input')
      scrollMaxHeightInput.type = 'text'
      scrollMaxHeightInput.className = 'b3-text-field'
      scrollMaxHeightInput.placeholder = t('ui.buttonItems.mobile.39', undefined, '如: 700px')
      scrollMaxHeightInput.value = button.cardScrollMaxHeight || '700px'
      scrollMaxHeightInput.style.cssText = 'font-size: 13px;'
      scrollMaxHeightInput.onchange = () => { button.cardScrollMaxHeight = scrollMaxHeightInput.value }
      cardConfigDivMobile.appendChild(scrollMaxHeightInput)

      dbConfigDiv.appendChild(cardConfigDivMobile)

      // 要显示的列名
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.showColumns', undefined, '显示列名（逗号分隔）'), (button.showColumns || []).join(','), t('ui.buttonItems.mobile.showColumnsPlaceholder', undefined, 'DO,预计分钟,时间段'), (v) => {
        button.showColumns = v.split(',').map(s => s.trim()).filter(s => s)
      }))

      // 时间段列名
      dbConfigDiv.appendChild(createInputField(t('ui.buttonItems.mobile.timeRangeColumn', undefined, '时间段列名'), button.timeRangeColumnName || '时间段', t('ui.buttonItems.mobile.timeRangeColumnPlaceholder', undefined, '如: 时间段'), (v) => { button.timeRangeColumnName = v }))

      authorToolContainer.appendChild(dbConfigDiv)

      // 叶归LifeLog适配配置区
      const lifeLogConfigDiv = document.createElement('div')
      lifeLogConfigDiv.id = 'life-log-config-mobile'
      lifeLogConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'
      
      // 笔记本ID输入
      const notebookIdLabel = document.createElement('label')
      notebookIdLabel.textContent = t('ui.buttonItems.mobile.40', undefined, '📚 笔记本ID')
      notebookIdLabel.style.cssText = 'font-size: 13px; font-weight: 500;'
      lifeLogConfigDiv.appendChild(notebookIdLabel)
      
      const notebookIdInput = document.createElement('input')
      notebookIdInput.type = 'text'
      notebookIdInput.className = 'b3-text-field'
      notebookIdInput.placeholder = t('ui.buttonItems.mobile.41', undefined, '请输入笔记本ID，如：20250101000000-aaaaaa')
      notebookIdInput.value = button.lifeLogNotebookId || ''
      notebookIdInput.style.cssText = 'font-size: 13px;'
      notebookIdInput.onchange = () => { button.lifeLogNotebookId = notebookIdInput.value }
      lifeLogConfigDiv.appendChild(notebookIdInput)
      
      const notebookIdHint = document.createElement('div')
      notebookIdHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
      notebookIdHint.textContent = t('ui.buttonItems.mobile.42', undefined, '💡 指定内容将要追加到的笔记本ID，不能为空')
      lifeLogConfigDiv.appendChild(notebookIdHint)
      
      // 分类选项输入
      const categoriesLabel = document.createElement('label')
      categoriesLabel.textContent = t('ui.buttonItems.mobile.43', undefined, '📝 分类选项（每行一个）')
      categoriesLabel.style.cssText = 'font-size: 13px; font-weight: 500; margin-top: 8px;'
      lifeLogConfigDiv.appendChild(categoriesLabel)

      const categoriesTextarea = document.createElement('textarea')
      categoriesTextarea.className = 'b3-text-field'
      categoriesTextarea.value = button.lifeLogCategories?.join('\n') || '学习\n工作\n生活'
      categoriesTextarea.placeholder = t('ui.buttonItems.mobile.44', undefined, '每行输入一个分类，例如：\n学习\n工作\n生活')
      categoriesTextarea.rows = 4
      categoriesTextarea.style.cssText = 'font-size: 13px; resize: vertical; min-height: 100px;'
      categoriesTextarea.onchange = () => { 
        button.lifeLogCategories = categoriesTextarea.value.split('\n').map(cat => cat.trim()).filter(cat => cat)
      }
      lifeLogConfigDiv.appendChild(categoriesTextarea)

      const categoriesHint = document.createElement('div')
      categoriesHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
      categoriesHint.textContent = t('ui.buttonItems.mobile.45', undefined, '💡 每行输入一个分类选项，点击按钮后会弹出选择对话框')
      lifeLogConfigDiv.appendChild(categoriesHint)

      // 分类按钮字体大小
      const fontSizeLabel = document.createElement('label')
      fontSizeLabel.textContent = t('ui.buttonItems.mobile.46', undefined, '🔤 分类按钮字体大小（px）')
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
      paddingLabel.textContent = t('ui.buttonItems.mobile.47', undefined, '📐 分类按钮上下边距（px）')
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

      // 输入框字体大小
      const inputFontSizeLabel = document.createElement('label')
      inputFontSizeLabel.textContent = t('ui.buttonItems.mobile.48', undefined, '📝 输入框字体大小（px）')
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

      authorToolContainer.appendChild(lifeLogConfigDiv)

      // 弹窗框模板选择配置区
      const popupSelectConfigDiv = document.createElement('div')
      popupSelectConfigDiv.id = 'popup-select-config-mobile'
      popupSelectConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      const popupSelectTitle = document.createElement('label')
      popupSelectTitle.textContent = t('ui.buttonItems.mobile.49', undefined, '📋 模板列表')
      popupSelectTitle.style.cssText = 'font-size: 13px; font-weight: 500;'
      popupSelectConfigDiv.appendChild(popupSelectTitle)

      const popupSelectHint = document.createElement('div')
      popupSelectHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
      popupSelectHint.textContent = t('ui.buttonItems.mobile.50', undefined, '💡 左边填模板名称（显示在弹窗上），右边填插入的模板内容')
      popupSelectConfigDiv.appendChild(popupSelectHint)

      const popupSelectRowsContainer = document.createElement('div')
      popupSelectRowsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
      popupSelectConfigDiv.appendChild(popupSelectRowsContainer)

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
          nameInput.placeholder = t('ui.buttonItems.mobile.51', undefined, '模板名称')
          nameInput.value = tpl.name
          nameInput.style.cssText = 'font-size: 13px; flex: 1; min-width: 0;'
          nameInput.onchange = () => { button.popupSelectTemplates![idx].name = nameInput.value }

          const contentInput = document.createElement('input')
          contentInput.type = 'text'
          contentInput.className = 'b3-text-field'
          contentInput.placeholder = t('ui.buttonItems.mobile.52', undefined, '模板内容')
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
      addRowBtn.textContent = t('ui.buttonItems.mobile.53', undefined, '+ 添加模板')
      addRowBtn.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
      addRowBtn.onclick = () => {
        button.popupSelectTemplates!.push({ name: '', content: '' })
        renderPopupSelectRows()
      }
      popupSelectConfigDiv.appendChild(addRowBtn)

      authorToolContainer.appendChild(popupSelectConfigDiv)

      // 连续点击自定义按钮配置区
      const buttonSequenceConfigDiv = document.createElement('div')
      buttonSequenceConfigDiv.id = 'button-sequence-config-mobile'
      buttonSequenceConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      const buttonSequenceTitle = document.createElement('label')
      buttonSequenceTitle.textContent = t('ui.buttonItems.mobile.54', undefined, '🔗 按钮序列')
      buttonSequenceTitle.style.cssText = 'font-size: 13px; font-weight: 500;'
      buttonSequenceConfigDiv.appendChild(buttonSequenceTitle)

      const buttonSequenceHint = document.createElement('div')
      buttonSequenceHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface-light);'
      buttonSequenceHint.textContent = t('ui.buttonItems.mobile.55', undefined, '💡 左边选择要点击的按钮，右边填点击后等待的间隔时间（毫秒）')
      buttonSequenceConfigDiv.appendChild(buttonSequenceHint)

      const buttonSequenceRowsContainer = document.createElement('div')
      buttonSequenceRowsContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px;'
      buttonSequenceConfigDiv.appendChild(buttonSequenceRowsContainer)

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
      const getAvailableButtonsMobile = () => {
        return context.buttonConfigs
          .filter(btn => btn.id !== button.id && btn.id !== 'overflow-button-mobile')
          .sort((a, b) => a.sort - b.sort)
      }

      const renderButtonSequenceRows = () => {
        buttonSequenceRowsContainer.innerHTML = ''
        const availableButtons = getAvailableButtonsMobile()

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
          defaultOption.textContent = t('ui.buttonItems.mobile.56', undefined, '-- 请选择按钮 --')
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
          delayInput.placeholder = t('ui.buttonItems.mobile.57', undefined, '间隔(ms)')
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
      addSequenceRowBtn.textContent = t('ui.buttonItems.mobile.58', undefined, '+ 添加步骤')
      addSequenceRowBtn.style.cssText = 'padding: 6px 12px; border: 1px dashed var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-surface); color: var(--b3-theme-on-surface); cursor: pointer; font-size: 13px; align-self: flex-start;'
      addSequenceRowBtn.onclick = () => {
        button.buttonSequenceSteps!.push({ buttonId: '', buttonName: '', delayMs: 200 })
        renderButtonSequenceRows()
      }
      buttonSequenceConfigDiv.appendChild(addSequenceRowBtn)

      authorToolContainer.appendChild(buttonSequenceConfigDiv)

      // 滚动文档配置区
      const scrollDocConfigDiv = document.createElement('div')
      scrollDocConfigDiv.id = 'scroll-doc-config-mobile'
      scrollDocConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      const scrollDocTitle = document.createElement('label')
      scrollDocTitle.textContent = t('ui.buttonItems.mobile.59', undefined, '📜 滚动方向')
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
      topRadio.name = `scroll-direction-mobile-${button.id}`
      topRadio.value = 'top'
      topRadio.checked = currentDirection === 'top'
      topRadio.onchange = () => { button.scrollDirection = 'top' }
      topRadioWrapper.appendChild(topRadio)
      topRadioWrapper.appendChild(document.createTextNode(t('ui.buttonItems.mobile.scrollToTop', undefined, '滚动文档顶部')))
      radioContainer.appendChild(topRadioWrapper)

      // 滚动到底部选项
      const bottomRadioWrapper = document.createElement('label')
      bottomRadioWrapper.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;'
      const bottomRadio = document.createElement('input')
      bottomRadio.type = 'radio'
      bottomRadio.name = `scroll-direction-mobile-${button.id}`
      bottomRadio.value = 'bottom'
      bottomRadio.checked = currentDirection === 'bottom'
      bottomRadio.onchange = () => { button.scrollDirection = 'bottom' }
      bottomRadioWrapper.appendChild(bottomRadio)
      bottomRadioWrapper.appendChild(document.createTextNode(t('ui.buttonItems.mobile.scrollToBottom', undefined, '滚动文档底部')))
      radioContainer.appendChild(bottomRadioWrapper)

      scrollDocConfigDiv.appendChild(radioContainer)
      authorToolContainer.appendChild(scrollDocConfigDiv)

      // 图片快捷导入配置区
      const imageUploadConfigDiv = document.createElement('div')
      imageUploadConfigDiv.id = 'image-upload-config-mobile'
      imageUploadConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      // 功能说明
      const imageUploadDesc = document.createElement('div')
      imageUploadDesc.innerHTML = t('ui.buttonItems.mobile.imageUploadHelp', undefined, `
        <div style="font-size: 12px; color: #60a5fa; margin-bottom: 8px;">
          📸 <strong>使用说明：</strong>选择本地图片后自动上传并插入到今日日记底部
        </div>
        <div style="font-size: 11px; color: var(--b3-theme-on-surface-light); background: var(--b3-theme-surface-light); padding: 6px 10px; border-radius: 6px; margin-bottom: 10px; line-height: 1.5;">
          💡 <strong>记事弹窗插入：</strong>若在「一键记事」中开启<strong>思源块编辑模式</strong>，点击图片按钮会直接插入到弹窗编辑器光标位置（支持多选、连续插入），不再追加到日记。开启下方「无光标时先弹窗输入内容再选图」开关后，在弹窗内点击图片按钮会直接使用当前输入内容作为模板内容，选图后按模板写入日记底部。
        </div>
      `)
      imageUploadConfigDiv.appendChild(imageUploadDesc)

      // 笔记本ID
      const notebookIdRow = document.createElement('div')
      notebookIdRow.style.cssText = 'display: flex; align-items: center; gap: 8px;'

      const imgNotebookLabel = document.createElement('label')
      imgNotebookLabel.innerHTML = t('ui.buttonItems.mobile.60', undefined, '📓 <strong>日记笔记本ID</strong>')
      imgNotebookLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-background); min-width: 120px; flex-shrink: 0;'

      const imgNotebookInput = document.createElement('input')
      imgNotebookInput.className = 'b3-text-field'
      imgNotebookInput.type = 'text'
      imgNotebookInput.value = button.imageUploadNotebookId || ''
      imgNotebookInput.placeholder = t('ui.buttonItems.mobile.61', undefined, '输入日记所在笔记本ID')
      imgNotebookInput.style.cssText = 'width: 100%; font-size: 14px; padding: 6px 8px;'
      imgNotebookInput.onchange = () => { button.imageUploadNotebookId = imgNotebookInput.value }

      notebookIdRow.appendChild(imgNotebookLabel)
      notebookIdRow.appendChild(imgNotebookInput)
      imageUploadConfigDiv.appendChild(notebookIdRow)

      // 无光标时弹窗输入 + 模板设置
      imageUploadConfigDiv.appendChild(createImagePromptConfigField(button))

      authorToolContainer.appendChild(imageUploadConfigDiv)

      // 悬浮弹窗透明度配置（⑨⑩⑪）
      const floatOpacityConfigDiv = document.createElement('div')
      floatOpacityConfigDiv.id = 'float-opacity-config-mobile'
      floatOpacityConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 8px;'

      const opacityLabel = document.createElement('label')
      opacityLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
      opacityLabel.textContent = t('ui.buttonItems.mobile.62', undefined, '悬浮弹窗透明度')
      floatOpacityConfigDiv.appendChild(opacityLabel)

      const opacityRow = document.createElement('div')
      opacityRow.style.cssText = 'display: flex; align-items: center; gap: 12px;'

      const opacitySlider = document.createElement('input')
      opacitySlider.type = 'range'
      opacitySlider.min = '1'
      opacitySlider.max = '100'
      opacitySlider.value = String(Math.round((button.floatOpacity ?? 0.72) * 100))
      opacitySlider.style.cssText = 'flex: 1; accent-color: var(--b3-theme-primary);'

      let floatOpacityPersistTimer: ReturnType<typeof setTimeout> | null = null
      const scheduleFloatOpacityPersist = () => {
        if (floatOpacityPersistTimer) clearTimeout(floatOpacityPersistTimer)
        floatOpacityPersistTimer = setTimeout(() => {
          // 只持久化，不重初始化工具栏：
          // floatOpacity 在按钮点击时实时读取（toggleVisibility(config)），下次点击自然生效；
          // 且滑杆 input 已实时更新预览面板背景。
          // 以前这里还调 updateMobileToolbar()，每次拖动都全量重建工具栏
          // （CSS 注入 / breadcrumb 变 fixed / 重建按钮），手机端设置界面布局反复抖动
          // → "每调一下立刻跑走"（见 DEV_NOTES）。
          void (async () => {
            try {
              await context.saveData('mobileButtonConfigs', context.buttonConfigs)
            } catch (e) {
              logger.warn('[floatOpacity] persist failed:', e)
            }
          })()
        }, 250)
      }

      opacitySlider.addEventListener('input', () => {
        const val = parseInt(opacitySlider.value)
        button.floatOpacity = val / 100
        opacityValue.textContent = val + '%'
        const alpha = val / 100
        const ids = ['mobile-tabs-bar', 'mobile-outline-panel', 'mobile-doc-nav-bar']
        ids.forEach(id => {
          const el = document.getElementById(id)
          if (el) el.style.background = `rgba(255,255,255,${alpha})`
        })

        // 防止 slider 拖动过程中触发过多次初始化/保存；
        // 持久化 floatOpacity，下次点击面板时生效（不再重初始化工具栏，避免设置界面抖动）
        scheduleFloatOpacityPersist()
      })

      const opacityValue = document.createElement('span')
      opacityValue.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface-light); min-width: 40px; text-align: right;'
      opacityValue.textContent = Math.round((button.floatOpacity ?? 0.72) * 100) + '%'

      const opacityHint = document.createElement('div')
      opacityHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      opacityHint.textContent = t('ui.buttonItems.mobile.63', undefined, '💡 调整悬浮弹窗背景的透明度，数值越小越透明（最小 1%）')

      opacityRow.appendChild(opacitySlider)
      opacityRow.appendChild(opacityValue)
      floatOpacityConfigDiv.appendChild(opacityRow)
      floatOpacityConfigDiv.appendChild(opacityHint)

      // 滚动隐藏/显示开关（向上滚动消失，下滑出现）
      const autoHideContainer = document.createElement('div')
      autoHideContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'

      const autoHideRow = document.createElement('div')
      autoHideRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

      const autoHideLabel = document.createElement('label')
      autoHideLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
      autoHideLabel.textContent = t('ui.buttonItems.mobile.64', undefined, '滚动隐藏/显示')

      const autoHideSwitch = document.createElement('input')
      autoHideSwitch.type = 'checkbox'
      autoHideSwitch.className = 'b3-switch'
      autoHideSwitch.checked = button.autoHideOnScroll ?? false

      autoHideRow.appendChild(autoHideLabel)
      autoHideRow.appendChild(autoHideSwitch)

      const autoHideHint = document.createElement('div')
      autoHideHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      autoHideHint.textContent = t('ui.buttonItems.mobile.65', undefined, '向上滚动：面板消失；向下滚动：面板重新出现')

      autoHideSwitch.onchange = async () => {
        button.autoHideOnScroll = autoHideSwitch.checked
        await context.saveData('mobileButtonConfigs', context.buttonConfigs)
        context.updateMobileToolbar?.()
      }

      autoHideContainer.appendChild(autoHideRow)
      autoHideContainer.appendChild(autoHideHint)
      floatOpacityConfigDiv.appendChild(autoHideContainer)

      // 底部距离配置（⑪前一篇/后一篇文档专用）
      const bottomDistanceContainer = document.createElement('div')
      bottomDistanceContainer.id = 'doc-nav-bottom-distance-config-mobile'
      bottomDistanceContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'

      const bottomDistLabel = document.createElement('label')
      bottomDistLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
      bottomDistLabel.textContent = t('ui.buttonItems.mobile.66', undefined, '距离底部高度')

      const bottomDistRow = document.createElement('div')
      bottomDistRow.style.cssText = 'display: flex; align-items: center; gap: 12px;'

      const bottomDistSlider = document.createElement('input')
      bottomDistSlider.type = 'range'
      bottomDistSlider.min = '0'
      bottomDistSlider.max = '200'
      bottomDistSlider.step = '1'
      bottomDistSlider.value = String(button.bottomDistance ?? 80)
      bottomDistSlider.style.cssText = 'flex: 1; accent-color: var(--b3-theme-primary);'

      const bottomDistValue = document.createElement('span')
      bottomDistValue.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface-light); min-width: 40px; text-align: right;'
      bottomDistValue.textContent = (button.bottomDistance ?? 80) + 'px'

      bottomDistSlider.addEventListener('input', () => {
        const val = parseInt(bottomDistSlider.value)
        button.bottomDistance = val
        bottomDistValue.textContent = val + 'px'
        // 实时更新已显示的导航栏
        const navBar = document.getElementById('mobile-doc-nav-bar')
        if (navBar) navBar.style.bottom = val + 'px'
      })

      const bottomDistHint = document.createElement('div')
      bottomDistHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      bottomDistHint.textContent = t('ui.buttonItems.mobile.67', undefined, '💡 调整导航栏距离屏幕底部的距离（0~200px）')

      bottomDistRow.appendChild(bottomDistSlider)
      bottomDistRow.appendChild(bottomDistValue)
      bottomDistanceContainer.appendChild(bottomDistLabel)
      bottomDistanceContainer.appendChild(bottomDistRow)
      bottomDistanceContainer.appendChild(bottomDistHint)
      floatOpacityConfigDiv.appendChild(bottomDistanceContainer)

      // 弹窗位置选择（⑨⑩⑪ 共用）
      const positionContainer = document.createElement('div')
      positionContainer.id = 'float-panel-position-config-mobile'
      positionContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'

      const positionLabel = document.createElement('label')
      positionLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
      positionLabel.textContent = t('ui.buttonItems.mobile.68', undefined, '弹窗位置')
      positionContainer.appendChild(positionLabel)

      const positionOptionsWrap = document.createElement('div')
      positionOptionsWrap.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding: 8px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

      const currentPositionValue = button.floatPanelPosition || 'center'

      const positionItems = [
        { value: 'top', label: t('ui.buttonItems.mobile.69', undefined, '⬆️ 顶部') },
        { value: 'center', label: t('ui.buttonItems.mobile.70', undefined, '⏺ 居中（默认）') },
        { value: 'bottom', label: t('ui.buttonItems.mobile.71', undefined, '⬇️ 底部') },
      ]

      positionItems.forEach(item => {
        const radioWrap = document.createElement('label')
        radioWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; font-weight: 500; padding: 6px 10px; border-radius: 6px; transition: background 0.2s;'
        radioWrap.addEventListener('mouseenter', () => { radioWrap.style.background = 'rgba(66, 133, 244, 0.08)' })
        radioWrap.addEventListener('mouseleave', () => { radioWrap.style.background = 'transparent' })

        const radio = document.createElement('input')
        radio.type = 'radio'
        radio.name = 'float-panel-position-mobile-' + button.id
        radio.value = item.value
        radio.checked = currentPositionValue === item.value
        radio.style.cssText = 'cursor: pointer; width: 16px; height: 16px; accent-color: var(--b3-theme-primary);'

        radio.addEventListener('click', async () => {
          button.floatPanelPosition = item.value as 'top' | 'center' | 'bottom'
          await context.saveData('mobileButtonConfigs', context.buttonConfigs)
          context.updateMobileToolbar?.()
        })

        radioWrap.appendChild(radio)
        radioWrap.appendChild(document.createTextNode(item.label))
        positionOptionsWrap.appendChild(radioWrap)
      })

      const positionHint = document.createElement('div')
      positionHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface); opacity: 0.7; margin-top: 2px;'
      positionHint.textContent = t('ui.buttonItems.mobile.72', undefined, '💡 选择悬浮弹窗的垂直位置')

      positionContainer.appendChild(positionOptionsWrap)
      positionContainer.appendChild(positionHint)
      floatOpacityConfigDiv.appendChild(positionContainer)

      // 最大可见标签数（仅 mobile-tabs 类型显示）
      const maxVisibleTabsContainer = document.createElement('div')
      maxVisibleTabsContainer.id = 'max-visible-tabs-config-mobile'
      maxVisibleTabsContainer.style.cssText = 'display: none; flex-direction: column; gap: 6px; margin-top: 4px;'

      const maxVisibleRow = document.createElement('div')
      maxVisibleRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 12px;'

      const maxVisibleLabel = document.createElement('label')
      maxVisibleLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
      maxVisibleLabel.textContent = t('ui.buttonItems.mobile.73', undefined, '最大可见标签数')

      const maxVisibleInput = document.createElement('input')
      maxVisibleInput.type = 'number'
      maxVisibleInput.min = '1'
      maxVisibleInput.max = '10'
      maxVisibleInput.value = String(button.maxVisibleTabs ?? 10)
      maxVisibleInput.style.cssText = 'width: 60px; text-align: center; font-size: 13px; padding: 4px 6px; border-radius: 4px; border: 1px solid var(--b3-theme-surface-lighter); background: var(--b3-theme-surface); color: var(--b3-theme-on-background);'

      maxVisibleRow.appendChild(maxVisibleLabel)
      maxVisibleRow.appendChild(maxVisibleInput)

      const maxVisibleHint = document.createElement('div')
      maxVisibleHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      maxVisibleHint.textContent = t('ui.buttonItems.mobile.74', undefined, '超出此数量的标签页可手动向下滚动查看（1~10，默认 10）')

      maxVisibleInput.addEventListener('change', async () => {
        let val = parseInt(maxVisibleInput.value)
        if (isNaN(val) || val < 1) val = 1
        if (val > 10) val = 10
        maxVisibleInput.value = String(val)
        button.maxVisibleTabs = val
        updateMaxVisibleTabs(val)
        await context.saveData('mobileButtonConfigs', context.buttonConfigs)
        context.updateMobileToolbar?.()
      })

      maxVisibleTabsContainer.appendChild(maxVisibleRow)
      maxVisibleTabsContainer.appendChild(maxVisibleHint)
	      floatOpacityConfigDiv.appendChild(maxVisibleTabsContainer)

	      // 折叠样式选择（⑨⑩ 共用）
	      const collapseStyleContainer = document.createElement('div')
	      collapseStyleContainer.id = 'collapse-style-config-mobile'
	      collapseStyleContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 4px;'

	      const collapseStyleLabel = document.createElement('label')
	      collapseStyleLabel.style.cssText = 'font-size: 13px; font-weight: 500; color: var(--b3-theme-on-background);'
	      collapseStyleLabel.textContent = t('ui.buttonItems.mobile.75', undefined, '折叠样式')
	      collapseStyleContainer.appendChild(collapseStyleLabel)

	      const collapseStyleOptionsWrap = document.createElement('div')
	      collapseStyleOptionsWrap.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding: 8px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'

	      const currentCollapseStyle = button.collapseStyle || 'preview'

	      const collapseStyleItems = [
	        { value: 'preview', label: t('ui.buttonItems.mobile.76', undefined, '方案一：收起显示项目预览') },
	        { value: 'minimal', label: t('ui.buttonItems.mobile.77', undefined, '方案二：收起仅显示展开手柄') },
	      ]

	      collapseStyleItems.forEach(item => {
	        const radioWrap = document.createElement('label')
	        radioWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; font-weight: 500; padding: 6px 10px; border-radius: 6px; transition: background 0.2s;'
	        radioWrap.addEventListener('mouseenter', () => { radioWrap.style.background = 'rgba(66, 133, 244, 0.08)' })
	        radioWrap.addEventListener('mouseleave', () => { radioWrap.style.background = 'transparent' })

	        const radio = document.createElement('input')
	        radio.type = 'radio'
	        radio.name = 'collapse-style-mobile-' + button.id
	        radio.value = item.value
	        radio.checked = currentCollapseStyle === item.value
	        radio.style.cssText = 'cursor: pointer; width: 16px; height: 16px; accent-color: var(--b3-theme-primary);'

		        radio.addEventListener('click', async () => {
		          button.collapseStyle = item.value as 'preview' | 'minimal'
		          await context.saveData('mobileButtonConfigs', context.buttonConfigs)
		          context.updateMobileToolbar?.()
		          // 如果面板当前可见，自动关闭让用户下次打开时生效
		          window.dispatchEvent(new CustomEvent('collapse-style-saved'))
		        })

	        radioWrap.appendChild(radio)
	        radioWrap.appendChild(document.createTextNode(item.label))
	        collapseStyleOptionsWrap.appendChild(radioWrap)
	      })

	      const collapseStyleHint = document.createElement('div')
	      collapseStyleHint.style.cssText = 'font-size: 11px; color: var(--b3-theme-on-surface); opacity: 0.7; margin-top: 2px;'
	      collapseStyleHint.textContent = t('ui.buttonItems.mobile.78', undefined, '💡 选择收起时面板的显示方式')

	      collapseStyleContainer.appendChild(collapseStyleOptionsWrap)
	      collapseStyleContainer.appendChild(collapseStyleHint)
	      floatOpacityConfigDiv.appendChild(collapseStyleContainer)

	      authorToolContainer.appendChild(floatOpacityConfigDiv)

	      // 朗读按钮配置区（块菜单入口开关）
	      const ttsBlockMenuConfigDiv = createTtsBlockMenuConfig(button)
	      ttsBlockMenuConfigDiv.id = 'tts-block-menu-config-mobile'
	      ttsBlockMenuConfigDiv.style.cssText += ' margin-top: 8px; padding: 10px 12px; background: rgba(66, 133, 244, 0.06); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.15);'
	      authorToolContainer.appendChild(ttsBlockMenuConfigDiv)

      // 日记顶部或底部配置区（说明 + 位置选择 + 笔记本ID + 等待时间配置）
      const diaryConfigDiv = document.createElement('div')
      diaryConfigDiv.id = 'diary-config-mobile'
      diaryConfigDiv.style.cssText = 'display: flex; flex-direction: column; gap: 10px; padding: 15px; background: linear-gradient(135deg, rgba(34, 197, 94, 0.1), rgba(59, 130, 246, 0.1)); border-radius: 8px; border: 1px solid rgba(34, 197, 94, 0.3);'

      const diaryTitle = document.createElement('div')
      diaryTitle.style.cssText = 'font-size: 14px; font-weight: 600; color: #22c55e; display: flex; align-items: center; gap: 8px;'
      diaryTitle.innerHTML = t('ui.buttonItems.mobile.79', undefined, '<span>📇</span><span>功能说明</span>')
      diaryConfigDiv.appendChild(diaryTitle)

      const diaryDesc = document.createElement('div')
      diaryDesc.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); line-height: 1.6;'
      diaryDesc.innerHTML = t('ui.buttonItems.mobile.80', undefined, '此功能会：<br>1. 使用快捷键 <b>Alt+5</b> 或 API 打开日记<br>2. 根据下方设置决定跳转位置<br>💡 配置笔记本ID后将直接使用API，无需弹窗选择')
      diaryConfigDiv.appendChild(diaryDesc)

      // 位置选择配置
      const diaryPositionContainerMobile = document.createElement('div')
      diaryPositionContainerMobile.style.cssText = 'display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 12px; background: rgba(66, 133, 244, 0.08); border-radius: 6px; border: 1px solid rgba(66, 133, 244, 0.2);'

      const diaryPositionLabelMobile = document.createElement('label')
      diaryPositionLabelMobile.textContent = t('ui.buttonItems.mobile.81', undefined, '📍 打开后位置')
      diaryPositionLabelMobile.style.cssText = 'font-size: 14px; color: var(--b3-theme-primary); font-weight: 600; display: flex; align-items: center; gap: 6px;'
      diaryPositionContainerMobile.appendChild(diaryPositionLabelMobile)

      const diaryPositionOptionsMobile = document.createElement('div')
      diaryPositionOptionsMobile.style.cssText = 'display: flex; flex-direction: column; gap: 12px;'

      const currentPositionMobile = button.diaryPosition || 'top'

      // 顶部选项
      const diaryTopRadioContainerMobile = document.createElement('label')
      diaryTopRadioContainerMobile.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
      diaryTopRadioContainerMobile.addEventListener('mouseenter', () => { diaryTopRadioContainerMobile.style.background = 'rgba(66, 133, 244, 0.08)' })
      diaryTopRadioContainerMobile.addEventListener('mouseleave', () => { diaryTopRadioContainerMobile.style.background = 'transparent' })
      const diaryTopRadioMobile = document.createElement('input')
      diaryTopRadioMobile.type = 'radio'
      diaryTopRadioMobile.name = 'diary-position-mobile'
      diaryTopRadioMobile.value = 'top'
      diaryTopRadioMobile.checked = currentPositionMobile === 'top'
      diaryTopRadioMobile.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
      // 同时监听 click 和 change 事件，确保值被保存
      diaryTopRadioMobile.addEventListener('click', async () => {
        button.diaryPosition = 'top'
        await context.saveData('mobileButtonConfigs', context.buttonConfigs)
      })
      diaryTopRadioMobile.addEventListener('change', async () => {
        if (diaryTopRadioMobile.checked) {
          button.diaryPosition = 'top'
          await context.saveData('mobileButtonConfigs', context.buttonConfigs)
        }
      })
      diaryTopRadioContainerMobile.appendChild(diaryTopRadioMobile)
      diaryTopRadioContainerMobile.appendChild(document.createTextNode(t('ui.buttonItems.mobile.diaryTop', undefined, '⬆️ 日记顶部')))
      diaryPositionOptionsMobile.appendChild(diaryTopRadioContainerMobile)

      // 底部选项
      const diaryBottomRadioContainerMobile = document.createElement('label')
      diaryBottomRadioContainerMobile.style.cssText = 'display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 14px; font-weight: 500; padding: 8px 12px; border-radius: 6px; transition: background 0.2s;'
      diaryBottomRadioContainerMobile.addEventListener('mouseenter', () => { diaryBottomRadioContainerMobile.style.background = 'rgba(66, 133, 244, 0.08)' })
      diaryBottomRadioContainerMobile.addEventListener('mouseleave', () => { diaryBottomRadioContainerMobile.style.background = 'transparent' })
      const diaryBottomRadioMobile = document.createElement('input')
      diaryBottomRadioMobile.type = 'radio'
      diaryBottomRadioMobile.name = 'diary-position-mobile'
      diaryBottomRadioMobile.value = 'bottom'
      diaryBottomRadioMobile.checked = currentPositionMobile === 'bottom'
      diaryBottomRadioMobile.style.cssText = 'cursor: pointer; width: 18px; height: 18px; accent-color: var(--b3-theme-primary);'
      // 同时监听 click 和 change 事件，确保值被保存
      diaryBottomRadioMobile.addEventListener('click', async () => {
        button.diaryPosition = 'bottom'
        await context.saveData('mobileButtonConfigs', context.buttonConfigs)
      })
      diaryBottomRadioMobile.addEventListener('change', async () => {
        if (diaryBottomRadioMobile.checked) {
          button.diaryPosition = 'bottom'
          await context.saveData('mobileButtonConfigs', context.buttonConfigs)
        }
      })
      diaryBottomRadioContainerMobile.appendChild(diaryBottomRadioMobile)
      diaryBottomRadioContainerMobile.appendChild(document.createTextNode(t('ui.buttonItems.mobile.diaryBottom', undefined, '⬇️ 日记底部')))
      diaryPositionOptionsMobile.appendChild(diaryBottomRadioContainerMobile)

      diaryPositionContainerMobile.appendChild(diaryPositionOptionsMobile)

      // 保存单选按钮引用，用于刷新状态
      ;(diaryPositionOptionsMobile as any).diaryTopRadio = diaryTopRadioMobile
      ;(diaryPositionOptionsMobile as any).diaryBottomRadio = diaryBottomRadioMobile

      diaryConfigDiv.appendChild(diaryPositionContainerMobile)

      // 笔记本ID配置
      const diaryNotebookIdContainerMobile = document.createElement('div')
      diaryNotebookIdContainerMobile.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

      const diaryNotebookIdLabelMobile = document.createElement('label')
      diaryNotebookIdLabelMobile.textContent = t('ui.buttonItems.mobile.82', undefined, '📚 笔记本ID（可选）')
      diaryNotebookIdLabelMobile.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
      diaryNotebookIdContainerMobile.appendChild(diaryNotebookIdLabelMobile)

      const diaryNotebookIdInputMobile = document.createElement('input')
      diaryNotebookIdInputMobile.type = 'text'
      diaryNotebookIdInputMobile.value = button.diaryNotebookId || ''
      diaryNotebookIdInputMobile.placeholder = t('ui.buttonItems.mobile.83', undefined, '留空则使用 Alt+5 快捷键，如：20250101000000-aaaaaa')
      diaryNotebookIdInputMobile.style.cssText = 'width: 100%; padding: 8px 12px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-background); color: var(--b3-theme-on-background); font-size: 14px;'
      diaryNotebookIdInputMobile.addEventListener('input', () => {
        button.diaryNotebookId = diaryNotebookIdInputMobile.value
      })
      diaryNotebookIdContainerMobile.appendChild(diaryNotebookIdInputMobile)

      const diaryNotebookIdHintMobile = document.createElement('div')
      diaryNotebookIdHintMobile.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      diaryNotebookIdHintMobile.textContent = t('ui.buttonItems.mobile.84', undefined, '💡 填写后将直接调用API创建日记，不会弹出选择框')
      diaryNotebookIdContainerMobile.appendChild(diaryNotebookIdHintMobile)

      diaryConfigDiv.appendChild(diaryNotebookIdContainerMobile)

      // 等待时间配置（移动端）
      const waitTimeContainer = document.createElement('div')
      waitTimeContainer.style.cssText = 'display: flex; flex-direction: column; gap: 6px; margin-top: 8px;'

      const waitTimeLabel = document.createElement('label')
      waitTimeLabel.textContent = t('ui.buttonItems.mobile.85', undefined, '⏱ 移动端等待时间（毫秒）')
      waitTimeLabel.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface); font-weight: 500;'
      waitTimeContainer.appendChild(waitTimeLabel)

      const waitTimeInput = document.createElement('input')
      waitTimeInput.type = 'number'
      waitTimeInput.value = String(button.diaryWaitTime || 1000)
      waitTimeInput.min = '100'
      waitTimeInput.max = '10000'
      waitTimeInput.step = '100'
      waitTimeInput.style.cssText = 'width: 100%; padding: 8px 12px; border: 1px solid var(--b3-border-color); border-radius: 4px; background: var(--b3-theme-background); color: var(--b3-theme-on-background); font-size: 14px;'
      waitTimeInput.addEventListener('input', () => {
        button.diaryWaitTime = parseInt(waitTimeInput.value) || 1000
      })
      waitTimeContainer.appendChild(waitTimeInput)

      const waitTimeHint = document.createElement('div')
      waitTimeHint.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); opacity: 0.7;'
      waitTimeHint.textContent = t('ui.buttonItems.mobile.86', undefined, '💡 移动端加载日记较慢时可增加此值，默认 1000ms')
      waitTimeContainer.appendChild(waitTimeHint)

      diaryConfigDiv.appendChild(waitTimeContainer)

      authorToolContainer.appendChild(diaryConfigDiv)

      // 根据当前选择显示/隐藏配置区
      const updateVisibility = () => {
        const subtype = subtypeSelect.value
        ttsBlockMenuConfigDiv.style.display = subtype === 'tts' ? 'flex' : 'none'
        if (subtype === 'database') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'flex'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        } else if (subtype === 'diary' || subtype === 'diary-top' || subtype === 'diary-bottom') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'flex'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
          // 更新日记位置单选按钮状态
          const position = button.diaryPosition || 'top'
          if ((diaryPositionOptionsMobile as any).diaryTopRadio && (diaryPositionOptionsMobile as any).diaryBottomRadio) {
            // 使用 requestAnimationFrame 确保 DOM 更新
            requestAnimationFrame(() => {
              ;(diaryPositionOptionsMobile as any).diaryTopRadio.checked = (position === 'top')
              ;(diaryPositionOptionsMobile as any).diaryBottomRadio.checked = (position === 'bottom')

              // 强制触发重排
              void (diaryPositionOptionsMobile as any).diaryTopRadio.offsetWidth
              void (diaryPositionOptionsMobile as any).diaryBottomRadio.offsetWidth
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
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        } else if (subtype === 'popup-select') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'flex'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        } else if (subtype === 'button-sequence') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'flex'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        } else if (subtype === 'scroll-doc') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'flex'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        } else if (subtype === 'image-upload') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'flex'
	          floatOpacityConfigDiv.style.display = 'none'
		        } else if (subtype === 'clear-empty-blocks' || subtype === 'toggle-lock') {
	          docConfigDiv.style.display = 'none'
	          dbConfigDiv.style.display = 'none'
	          diaryConfigDiv.style.display = 'none'
	          lifeLogConfigDiv.style.display = 'none'
	          popupSelectConfigDiv.style.display = 'none'
	          buttonSequenceConfigDiv.style.display = 'none'
	          scrollDocConfigDiv.style.display = 'none'
	          imageUploadConfigDiv.style.display = 'none'
		          floatOpacityConfigDiv.style.display = 'none'
		          // 沉浸阅读模式：显示/隐藏锁定图标自定义
		          const toggleExtras = editForm.querySelector('.toggle-lock-extras') as HTMLElement | null
		          if (toggleExtras) toggleExtras.style.display = (subtype === 'toggle-lock') ? '' : 'none'
		        } else if (subtype === 'mobile-tabs' || subtype === 'mobile-outline' || subtype === 'doc-nav' || subtype === 'slide-comment' || subtype === 'tts') {
          docConfigDiv.style.display = 'none'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
	          floatOpacityConfigDiv.style.display = 'flex'
	          // 最大可见标签数仅 mobile-tabs 类型显示
	          maxVisibleTabsContainer.style.display = subtype === 'mobile-tabs' ? 'flex' : 'none'
	          // 弹窗位置仅 mobile-tabs 和 mobile-outline 显示
	          positionContainer.style.display = (subtype === 'mobile-tabs' || subtype === 'mobile-outline') ? 'flex' : 'none'
	          // 折叠样式仅 mobile-tabs 和 mobile-outline 显示
	          collapseStyleContainer.style.display = (subtype === 'mobile-tabs' || subtype === 'mobile-outline') ? 'flex' : 'none'
        } else {
          docConfigDiv.style.display = 'flex'
          dbConfigDiv.style.display = 'none'
          diaryConfigDiv.style.display = 'none'
          lifeLogConfigDiv.style.display = 'none'
          popupSelectConfigDiv.style.display = 'none'
          buttonSequenceConfigDiv.style.display = 'none'
          scrollDocConfigDiv.style.display = 'none'
          imageUploadConfigDiv.style.display = 'none'
          floatOpacityConfigDiv.style.display = 'none'
        }
      }
      ;(subtypeSelect as any).refreshForm = updateVisibility
      updateVisibility()

      // 沉浸阅读模式：额外显示锁定图标选择器（放在 authorToolContainer 内）
      const toggleLockExtras = document.createElement('div')
      toggleLockExtras.className = 'toggle-lock-extras'
      toggleLockExtras.style.display = 'none'
      toggleLockExtras.style.cssText = 'display: none; flex-direction: column; gap: 6px; margin-top: 4px;'
      const descTitle = document.createElement('div')
      descTitle.style.cssText = 'font-size: 12px; font-weight: 600; color: var(--b3-theme-primary); margin-bottom: 6px;'
      descTitle.textContent = t('ui.buttonItems.mobile.87', undefined, '📋 功能说明')
      toggleLockExtras.appendChild(descTitle)
      const descBox = document.createElement('div')
      descBox.style.cssText = 'font-size: 12px; color: var(--b3-theme-on-surface); background: var(--b3-theme-primary-lightest); border: 1px solid var(--b3-theme-primary-light); border-radius: 6px; padding: 10px 12px; margin-bottom: 8px; line-height: 1.6;'
      descBox.innerHTML = t('ui.buttonItems.mobile.88', undefined, '🔒 <b>锁定文档</b>：防止误编辑，按钮显示锁定图标<br>🔓 <b>再次点击</b>：解锁文档，恢复编辑')
      toggleLockExtras.appendChild(descBox)
      toggleLockExtras.appendChild(createIconField(t('ui.buttonItems.mobile.lockIcon', undefined, '🔒锁定图标'), button.lockIcon || '🔒', (v) => {
        button.lockIcon = v
      }, context.showIconPicker, button.iconSize))
      authorToolContainer.appendChild(toggleLockExtras)
      ;(subtypeSelect as any).refreshForm?.()

      typeFieldsContainer.appendChild(authorToolContainer)
	    } else if (button.type === 'quick-note') {
      // 一键记事配置说明（统一使用自启动一键记事配置）
      const quickNoteContainer = document.createElement('div');
      quickNoteContainer.style.cssText = 'display: flex; flex-direction: column; gap: 12px; padding: 12px; background: linear-gradient(135deg, rgba(59, 130, 246, 0.1), rgba(139, 92, 246, 0.08)); border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 6px;';

      const header = document.createElement('div');
      header.style.cssText = 'display: flex; align-items: center; gap: 8px;';
      header.innerHTML = t('ui.buttonItems.mobile.89', undefined, '<span style="font-size: 16px;">📝</span><span style="font-weight: 600; color: #3b82f6;">功能说明</span>');
      quickNoteContainer.appendChild(header);

      const desc = document.createElement('div');
      desc.style.cssText = 'font-size: 13px; color: var(--b3-theme-on-surface-light); line-height: 1.6;';
      desc.innerHTML = t('ui.buttonItems.mobile.90', undefined, '本按钮的功能是触发一键记事弹窗。<br>注：保存方式、插入位置、输入格式统一使用【一键记事弹窗】中的配置；目标文档 ID 可在下方填写，填写后本按钮固定追加到该文档');
      quickNoteContainer.appendChild(desc);

      const linkContainer = document.createElement('div');
      linkContainer.style.cssText = 'margin-top: 4px;';

      const link = document.createElement('a');
      link.href = '#';
      link.textContent = t('ui.buttonItems.mobile.91', undefined, '👉 点击此处跳转到【一键记事弹窗】配置');
      link.style.cssText = 'color: #3b82f6; text-decoration: underline; cursor: pointer; font-size: 13px;';
      link.onclick = (e) => {
        e.preventDefault();
        // 滚动到自启动一键记事配置区域
        const targetElement = document.getElementById('quick-note-settings-section');
        if (targetElement) {
          targetElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
          // 添加高亮效果
          const originalBg = targetElement.style.background;
          targetElement.style.background = '#fff9c4';
          setTimeout(() => {
            targetElement.style.background = originalBg;
          }, 2000);
        } else {
          alert(t('ui.buttonItems.mobile.quickNoteSettingsNotFound', undefined, '未找到【一键记事弹窗】配置区域，请在移动端设置'));
        }
      };
      linkContainer.appendChild(link);
      quickNoteContainer.appendChild(linkContainer);

      // 按钮级目标文档ID：填写后固定追加到该文档，留空跟随全局一键记事设置
      quickNoteContainer.appendChild(createQuickNoteTargetDocIdField(button));

      typeFieldsContainer.appendChild(quickNoteContainer);
    }
  }

  // 初始化类型字段（扩展工具栏按钮跳过）
  if (!isOverflowButton) {
    updateTypeFields()
  }

  // 图标输入框 - 需要保存引用以便在选择按钮时更新
  const iconField = createIconField(t('ui.buttonItems.mobile.icon', undefined, '图标'), button.icon, (v) => {
    button.icon = v
    // 更新显示的图标 - 使用特定的 class 来查找
    const iconSpan = item.querySelector('.toolbar-customizer-button-icon') as HTMLElement
    if (iconSpan) updateIconDisplay(iconSpan, v)
  }, context.showIconPicker, button.iconSize)
  editForm.appendChild(iconField)
  const iconInput = iconField.querySelector('input') as HTMLInputElement
  const iconPreview = iconField.querySelector('span') as HTMLElement
  editForm.appendChild(createInputField(t('ui.buttonItems.mobile.iconSize', undefined, '图标大小'), button.iconSize.toString(), '18', (v) => { button.iconSize = parseInt(v) || 18 }, 'number'))
  editForm.appendChild(createInputField(t('ui.buttonItems.mobile.buttonWidth', undefined, '按钮宽度'), button.minWidth.toString(), '32', (v) => { button.minWidth = parseInt(v) || 32 }, 'number'))
  editForm.appendChild(createInputField(t('ui.buttonItems.mobile.rightMargin', undefined, '右边距'), button.marginRight.toString(), '8', (v) => { button.marginRight = parseInt(v) || 8 }, 'number'))
  // 扩展工具栏按钮不显示排序字段（固定第一位）
  if (!isOverflowButton) {
    // 排序显示将移动到设置末尾
  }

  // 开关组容器 - 带边框和淡蓝色背景
  const switchesContainer = document.createElement('div')
  switchesContainer.style.cssText = `
    border: 1px solid var(--b3-border-color);
    border-radius: 6px;
    padding: 8px 12px;
    margin: 8px 0;
    background: rgba(66, 133, 244, 0.08);
  `

  // 右上角提示开关
  const notificationField = createSwitchField(t('ui.buttonItems.mobile.notification', undefined, '右上角提示'), button.showNotification, (v) => {
    button.showNotification = v
  })
  switchesContainer.appendChild(notificationField)

  // 分隔线
  const divider = document.createElement('div')
  divider.style.cssText = 'height: 1px; background: var(--b3-border-color); margin: 8px 0;'
  switchesContainer.appendChild(divider)

  // 只显示名称开关
  const showNameField = createSwitchField(t('ui.buttonItems.mobile.showNameOnly', undefined, '只显示名称'), button.showName ?? false, (v) => {
    button.showName = v
  })
  switchesContainer.appendChild(showNameField)
  // 添加提示文字
  const showNameHint = document.createElement('div')
  showNameHint.style.cssText = 'font-size: 10px; color: var(--b3-theme-on-surface-light); margin-top: 4px;'
  showNameHint.textContent = t('ui.buttonItems.mobile.92', undefined, '💡关闭只显示图标；最多显示4个字（大小自适应）')
  switchesContainer.appendChild(showNameHint)

  editForm.appendChild(switchesContainer)

  // 在设置末尾添加排序显示（只读）
  if (!isOverflowButton) {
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
    sortLabel.textContent = t('ui.buttonItems.mobile.93', undefined, '📊 当前排序位置')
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
    sortHint.textContent = t('ui.buttonItems.mobile.94', undefined, '💡 拖动按钮调整位置，排序会自动更新')
    sortDisplayContainer.appendChild(sortHint)
    
    editForm.appendChild(sortDisplayContainer)
  }

  header.onclick = (e) => {
    if ((e.target as HTMLElement).closest('button')) return
    isExpanded = !isExpanded
    editForm.style.display = isExpanded ? 'flex' : 'none'
    expandIcon.style.transform = isExpanded ? 'rotate(180deg)' : 'rotate(0deg)'
    // 记录展开状态，供 renderList 重建后恢复（避免编辑中的表单被收起）
    if (isExpanded) item.dataset.expanded = '1'
    else delete item.dataset.expanded

    // 当展开编辑区域时，调用 refreshForm 刷新配置区状态
    if (isExpanded) {
      // 滚动到该按钮，让展开的设置从头部看起（方案A：表单顶部对齐滚动容器顶部）。
      // 不能用 block:'center' 居中整个 item——表单高于视口时，浏览器会把 item 中心
      // 对齐视口中心，表头被滚出屏外，看起来"跑到其他地方"（已确认思源侧无滚动干扰）。
      editForm.style.scrollMarginTop = '16px' // 顶部留一点呼吸间距（思源弹窗标题栏在内容区外，不遮挡）
      setTimeout(() => {
        editForm.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 100)
      // 查找 subtypeSelect 元素（使用唯一ID）
      const subtypeSelect = editForm.querySelector(`#subtype-select-${button.id}`) as HTMLSelectElement
      if (subtypeSelect && (subtypeSelect as any).refreshForm) {
        // 使用 requestAnimationFrame 确保 DOM 渲染完成后再刷新
        requestAnimationFrame(() => {
          (subtypeSelect as any).refreshForm()
        })
      }
    }
  }

  item.appendChild(header)
  item.appendChild(editForm)
  return item
}

