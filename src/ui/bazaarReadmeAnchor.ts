/**
 * 集市 README 页内锚点修复。
 *
 * README 顶部的「打赏支持」按钮用的是页内锚点（#打赏支持），在 GitHub 上点击会直接滚到对应章节。
 * 但思源集市渲染 README 时会把所有相对链接（包括纯 #锚点）重写成仓库的绝对地址，
 * 并统一加 target="_blank"（kernel/util/lute.go 的 LinkTarget），点击就变成打开外部网页。
 *
 * 这里在集市页面捕获这类点击，改成在当前 README 容器内平滑滚动到对应标题，
 * 只在「本插件」的 README 页面生效（集市侧栏 data-name 为包名）。
 */

const README_ROOT_ID = 'configBazaarReadme'
const PACKAGE_NAME = 'siyuan-toolbar-customizer'

let clickHandler: ((event: MouseEvent) => void) | null = null

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 在 README 容器里找到锚点对应的标题元素 */
function findAnchorHeading(readme: HTMLElement, keywords: string[]): HTMLElement | null {
  const headings = Array.from(readme.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
  for (const heading of headings) {
    const text = (heading.textContent || '').trim()
    if (keywords.some(keyword => text.includes(keyword))) {
      return heading
    }
  }
  return null
}

/** 在 README 自身的滚动容器里滚动到标题，避免整页/外层容器一起动 */
function scrollHeadingIntoView(readme: HTMLElement, heading: HTMLElement): void {
  const scroller = readme.querySelector<HTMLElement>('.item__main')
  if (scroller) {
    const top = heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    scroller.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' })
    return
  }
  heading.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export function initBazaarReadmeAnchor(): void {
  cleanupBazaarReadmeAnchor()
  clickHandler = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const link = target.closest('a')
    if (!link) return
    const readme = link.closest<HTMLElement>(`#${README_ROOT_ID}`)
    if (!readme) return

    // 只处理本插件的 README（侧栏 data-name 即包名；再以链接里是否带本包名兜底）
    const side = readme.querySelector('.item__side')
    const packageName = side?.getAttribute('data-name') || ''
    const hrefForOwnerCheck = link.getAttribute('href') || ''
    const isOurReadme = packageName === PACKAGE_NAME
      || hrefForOwnerCheck.includes(PACKAGE_NAME)
    if (!isOurReadme) return

    const href = safeDecode(link.getAttribute('href') || '')
    let keywords: string[] | null = null
    if (href.includes('#打赏支持') || /打赏支持$/.test(href)) {
      keywords = ['打赏支持']
    } else if (href.includes('#support-the-project') || /support-the-project$/i.test(href)) {
      keywords = ['Support the Project']
    } else {
      // 容错：如果集市把 # 片段整段丢掉，退化为按按钮文字识别
      const text = (link.textContent || '').trim()
      if (text.includes('打赏支持')) {
        keywords = ['打赏支持']
      } else if (/Support$/i.test(text) && text.length <= 16) {
        keywords = ['Support the Project']
      }
    }
    if (!keywords) return

    const heading = findAnchorHeading(readme, keywords)
    if (!heading) return

    event.preventDefault()
    event.stopPropagation()
    scrollHeadingIntoView(readme, heading)
  }
  document.addEventListener('click', clickHandler, true)
}

export function cleanupBazaarReadmeAnchor(): void {
  if (clickHandler) {
    document.removeEventListener('click', clickHandler, true)
    clickHandler = null
  }
}
