const $ = query => document.querySelector(query)
const root = document.documentElement

// 主站统一处理访客同意、拒绝和撤回。本机预览无需加载远程脚本。
if (location.origin === 'https://cearl.cc') {
  const metrics = document.createElement('script')
  metrics.src = '/metrics/site.js'
  document.head.append(metrics)
}

const themeButton = $('[data-theme-toggle]')
const themes = ['system','light','dark']
const order = matchMedia('(prefers-color-scheme: dark)').matches ? themes : ['system','dark','light']
const themeKey = 'tenonbox.web.theme'
function switchTheme(value) {
  const mode = themes.includes(value) ? value : 'system'
  root.dataset.theme = mode
  const label = themeButton.dataset.names.split('|')[themes.indexOf(mode)]
  themeButton.title = label
  themeButton.setAttribute('aria-label', themeButton.dataset.label + ' · ' + label)
}
themeButton.dataset.label = themeButton.getAttribute('aria-label')
switchTheme(root.dataset.theme)
themeButton.hidden = false
themeButton.addEventListener('click', () => {
  const next = order[(order.indexOf(root.dataset.theme) + 1) % order.length]
  switchTheme(next)
  try { localStorage.setItem(themeKey, next) } catch { /* 仅在本页生效 */ }
})

const language = $('[data-language]')
function localizeHash() {
  language.hash = document.getElementById(location.hash.slice(1)) ? location.hash : ''
}
localizeHash()
window.addEventListener('hashchange', localizeHash)

const menu = $('.menu')
menu.hidden = false
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
  $('#nav').classList.toggle('open', open)
}
menu.addEventListener('click', event => {
  const opening = menu.getAttribute('aria-expanded') !== 'true'
  setMenu(opening)
  if (opening && !event.detail) $('#nav a').focus()
})
document.addEventListener('focusin', event => {
  if (!event.target.closest('.masthead')) setMenu(false)
})
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) setMenu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false)
    menu.focus()
  }
})

const status = $('.status')
let timeout
for (const button of document.querySelectorAll('[data-copy]')) {
  button.hidden = false
  button.addEventListener('click', async () => {
    const code = button.closest('.clone, .terminal').querySelector('code')
    try {
      await navigator.clipboard.writeText(code.textContent)
      window.cearlMetrics?.track('copy_command')
      button.classList.add('done')
      setTimeout(() => button.classList.remove('done'), 2000)
      status.textContent = button.dataset.success
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      status.textContent = button.dataset.fallback
    }
    clearTimeout(timeout)
    status.hidden = false
    timeout = setTimeout(() => { status.hidden = true }, 2300)
  })
}

const options = [...document.querySelectorAll('[data-screen]')]
if (options.length) {
  const screenshot = $('.shot img')
  const expand = document.querySelectorAll('[data-expand]')
  const dialog = $('dialog')
  const enlarged = $('dialog img')

  function show(option) {
    for (const item of options) item.setAttribute('aria-pressed',String(item === option))
    $('.mobile-description').textContent = option.querySelector('span span').textContent
    screenshot.alt = option.dataset.alt
    screenshot.src = option.href
    $('.chrome code').textContent = option.dataset.url
    for (const link of expand) link.href = option.href
  }

  for (const [index,option] of options.entries()) {
    option.setAttribute('role','button')
    option.setAttribute('aria-label',option.querySelector('strong').textContent)
    option.addEventListener('click',event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      show(option)
    })
    option.addEventListener('keydown',event => {
      if (event.key === ' ') { event.preventDefault(); option.click(); return }
      const step = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1}[event.key]
      if (!step) return
      event.preventDefault()
      const next = options[(index + step + options.length) % options.length]
      next.focus()
      show(next)
    })
  }
  show(options[0])
  root.classList.add('interactive')
  for (const link of expand) {
    link.addEventListener('click',event => {
      if (!dialog.showModal || event.metaKey || event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      enlarged.src = link.href
      enlarged.alt = screenshot.alt
      dialog.showModal()
      dialog.querySelector('div').scrollTo(0,0)
    })
  }
  dialog.addEventListener('click',event => {
    if(event.target === dialog) dialog.close()
  })
}
