import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { zh, en } from './content.mjs'
import { icon, stack } from './icons.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const output = join(root, 'dist')
const base = 'https://tenonbox.cearl.cc/'
const github = 'https://github.com/chess99/TenonBox'
const version = '0.5.0'
const release = github + '/releases/tag/v' + version
const docs = path => github + '/blob/main/' + (/^[A-Z]/.test(path) ? path : 'docs/' + path) + '.md'
const source = path => github + (path.endsWith('/') ? '/tree/main/' : '/blob/main/') + path
const logo = (await readFile(join(root,'../public/tenon.svg'),'utf8'))
  .replace(/<svg[^>]+>[\s\S]*?<path/, '<svg viewBox="0 0 40 42" width="31" height="33" fill="currentColor" aria-hidden="true"><path')
const brand = `${logo}<span>TenonBox</span>`
const commands = ['git clone ' + github + '.git my-saas', 'cd my-saas', 'npm ci', 'npm run dev']
const anchors = ['install','order','customize','services','deploy']
const docLink = (url, text) => `<a class="text-link" href="${url}">${text}${icon('out')}</a>`
const label = text => `<p class="eyebrow">${text}</p>`
const copy = (t, compact=false) => `<button type="button" class="copy" data-copy data-success="${t.copied}" data-fallback="${t.manual}" aria-label="${t.copy}" title="${t.copy}" hidden>${icon('copy')}${icon('check')}<span${compact?' class="sr"':''}>${t.copy}</span></button>`

function terminal(t){
  return `<div class="terminal">
    <div class="terminal-head"><span>${icon('terminal')}${t.shell}</span>${copy(t)}</div>
    <pre><code>${commands.map(command=>`<span>${command}</span>`).join('\n')}</code></pre>
  </div>`
}

function header(t, home, guide, language, onGuide) {
  return `<a class="skip" href="#main">${t.skip}</a>
    <header class="masthead"><div class="wrap bar">
      <a class="brand" href="${home}">${brand}</a>
      <nav id="nav" aria-label="${t.menu}">
        <a href="${home}#preview">${t.nav[0]}</a>
        <a href="${home}#features">${t.nav[1]}</a>
        <a href="${guide}"${onGuide?' aria-current="page"':''}>${t.nav[2]}</a>
        <a href="${home}#faq">${t.nav[3]}</a>
      </nav>
      <div class="actions">
        <a class="language" data-language href="${language}" lang="${t===zh?'en':'zh-CN'}" hreflang="${t===zh?'en':'zh-CN'}">${icon('globe')}${t.other}</a>
        <button class="theme" type="button" data-theme-toggle data-names="${t.themeNames.join('|')}" aria-label="${t.theme}" hidden>${icon('monitor')}${icon('sun')}${icon('moon')}</button>
        <a class="github" href="${github}" aria-label="GitHub">${icon('github')}<span>GitHub</span></a>
        <button class="menu" type="button" aria-label="${t.menu}" aria-expanded="false" aria-controls="nav" hidden>${icon('menu')}${icon('close')}</button>
      </div>
    </div></header>`
}

function illustration(t,assets) {
  return `<div class="art" aria-hidden="true">
    <div class="drawing">
      <div class="blueprint"></div>
      <svg viewBox="0 0 630 544" class="guides">
        <path d="M122 68V426M508 68V426M315 10V527" stroke-dasharray="4 5"/>
        <path d="M61 388 580 128M53 127 565 383M63 245 505 466M126 465 565 245" opacity=".45"/>
        <path d="M116 68h12m-6-6v12M502 68h12m-6-6v12M116 426h12m-6-6v12M502 426h12m-6-6v12"/>
      </svg>
      <img src="${assets}assembly.svg" width="630" height="544" fetchpriority="high" alt="">
      <svg viewBox="0 0 630 544" class="leaders">
        <path d="M430 102 501 66H604M172 246 102 211H19M467 416 541 453H610"/>
        <circle cx="430" cy="102" r="5"/><circle cx="172" cy="246" r="5"/><circle cx="467" cy="416" r="5"/>
      </svg>
      ${t.art.map((title,i)=>`<span class="tag tag-${i}">${title}</span>`).join('')}
    </div>
  </div>`
}

function landing(t,assets,guide) {
  const [first,second,em,last] = t.headline
  const screenIcons = ['home','card','user','panel']
  const screenPath = key => (t===zh?'/zh':'') + ({home:'/',pricing:'/pricing',account:'/settings',admin:'/admin'})[key]
  const screen = key => assets + key + (t===zh?'-zh':'-en') + '.webp'
  return `<section class="hero wrap">
    <div class="pitch">
      <a class="update" href="${release}"><span><i></i>v${version}</span>${t.intro}${icon('out')}</a>
      <h1>${first}<br>${second}<em>${em}</em>${last}</h1>
      <p class="lead">${t.lead}</p>
      <div class="cta">
        <a class="button primary" href="#start">${t.start}${icon('arrow')}</a>
        <a class="button secondary" href="#preview">${icon('play')}${t.show}</a>
      </div>
      <div class="clone">${icon('terminal')}<code>git clone ${github}.git</code>${copy(t,true)}</div>
    </div>
    ${illustration(t,assets)}
  </section>
  <div class="technologies"><ul class="wrap" aria-label="${t.tools}">${stack}</ul></div>
  <section class="wrap section previews" id="preview">
    <div class="selector">
      ${label(t.previewLabel)}
      <h2>${t.preview}</h2>
      <div class="switcher" role="group" aria-label="${t.previewLabel}">
        ${t.screens.map(([id,title,body,alt],i)=>`<a class="option" data-screen="${id}" data-alt="${alt}" data-url="${screenPath(id)}" href="${screen(id)}">
          ${icon(screenIcons[i])}<span><strong>${title}</strong><span>${body}</span></span>${icon('arrow')}
        </a>`).join('')}
      </div>
    </div>
    <figure class="showcase">
      <div class="browser">
        <div class="chrome"><span aria-hidden="true"><i></i><i></i><i></i></span><code>${screenPath('home')}</code>
          <a data-expand href="${screen('home')}" aria-label="${t.expand}" title="${t.expand}">${icon('expand')}</a>
        </div>
        <a data-expand href="${screen('home')}" class="shot"><img width="1360" height="880" alt="${t.screens[0][3]}" loading="lazy" src="${screen('home')}"></a>
      </div>
      <figcaption><span class="mobile-description"></span>${t.previewNote}</figcaption>
    </figure>
    <dialog aria-label="${t.previewLabel}">
      <form method="dialog"><button aria-label="${t.close}">${icon('close')}</button></form>
      <div><img alt=""></div>
    </dialog>
  </section>
  <section class="section features" id="features">
    <div class="wrap">
      ${label(t.featuresLabel)}
      <h2>${t.features}</h2>
      <p class="intro">${t.featureIntro}</p>
      <div class="capabilities">
        ${t.items.map(([symbol,name,body,link,slug])=>`<article>
          ${icon(symbol)}<h3>${name}</h3><p>${body}</p>${docLink(docs(slug),link)}
        </article>`).join('')}
      </div>
      <div class="optional"><div><h3>${t.optional}</h3>${docLink(docs('product'),t.stackGuide)}</div>
        <ul>${t.extras.map(name=>`<li>${name}</li>`).join('')}</ul>
      </div>
    </div>
  </section>
  <section class="wrap section start" id="start">
    <div>
      ${label(t.quick)}<h2>${t.quickTitle}</h2>
      <p class="intro">${t.quickLead}</p>
      <a class="text-link" href="${guide}">${t.guideLink}${icon('arrow')}</a>
    </div>
    ${terminal(t)}
  </section>
  <section class="wrap section faq" id="faq">
    <h2>${t.questions}</h2>
    <div>${t.faq.map(([q,a])=>`<details><summary>${q}${icon('add')}</summary><p>${a}</p></details>`).join('')}</div>
  </section>`
}

function instructions(t,home){
  const title = i => `<h2 id="${anchors[i]}"><span>0${i+1}</span>${t.chapters[i]}</h2>`
  const files = ['src/product.json','src/site/Home.tsx','src/site/catalog.ts','src/modules/']
  return `<div class="wrap manual">
    <aside>
      <a class="text-link" href="${home}">${icon('back')}${t.back}</a>
      <nav aria-label="${t.contents}">${t.chapters.map((chapter,i)=>`<a href="#${anchors[i]}">${chapter}</a>`).join('')}</nav>
    </aside>
    <article>
      ${label(t.guide)}
      <h1>${t.guideHeading}</h1><p class="intro">${t.guideIntro}</p>
      ${title(0)}<p>${t.install}</p>${terminal(t)}
      <p>${t.open} <a href="${t.local}">${t.local}</a></p>
      <p class="notice">${t.localNote}</p>
      ${title(1)}<p>${t.sim}</p><ol>${t.order.map(step=>`<li>${step}</li>`).join('')}</ol>
      ${title(2)}<p>${t.replace}</p>
      <dl>${files.map((path,i)=>`<div><dt><a href="${source(path)}"><code>${path}</code></a></dt><dd>${t.edits[i]}</dd></div>`).join('')}</dl>
      ${docLink(docs('product'),t.customize)}
      ${title(3)}<p>${t.auth}</p><p>${t.pay}</p>
      <div class="references">${docLink(docs('identity'),t.links[0])}${docLink(docs('providers'),t.links[1])}</div>
      ${title(4)}<p>${t.deploy}</p>
      <dl>${['Node.js + PostgreSQL','Workers + D1'].map((host,i)=>`<div><dt>${host}</dt><dd>${t.hosts[i]}</dd></div>`).join('')}</dl>
      <div class="references">${['deployment','databases','UPGRADING','SECURITY'].map((slug,i)=>docLink(docs(slug),t.links[i+2])).join('')}</div>
    </article>
  </div>`
}

function render(t, isGuide) {
  const lang = t === en ? 'en/' : ''
  const page = isGuide ? 'guide/' : ''
  const rootPath = '../'.repeat(Boolean(lang) + Boolean(page)) || './'
  const assets = rootPath + 'assets/'
  const home = isGuide ? '../' : './'
  const guide = isGuide ? './' : 'guide/'
  const other = rootPath + (lang ? '' : 'en/') + page
  const name = isGuide ? t.guideTitle : t.title
  const description = isGuide ? t.guideDescription : t.description
  const canonical = base + lang + page
  const info = { '@context':'https://schema.org', name:'TenonBox', description, url:canonical, inLanguage:t.lang,
    ...(isGuide ? { '@type':'TechArticle', headline:name } : { '@type':'SoftwareSourceCode', codeRepository:github, programmingLanguage:'TypeScript',
      license:github+'/blob/main/LICENSE', version, image:base+'assets/social.png' }) }
  return `<!doctype html>
<html lang="${t.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name}</title>
  <meta name="description" content="${description}">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" hreflang="zh-CN" href="${base+page}">
  <link rel="alternate" hreflang="en" href="${base+'en/'+page}">
  <link rel="alternate" hreflang="x-default" href="${base+page}">
  <link rel="icon" type="image/svg+xml" href="${assets}tenon.svg">
  <meta property="og:title" content="${name}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="${isGuide?'article':'website'}">
  <meta property="og:site_name" content="TenonBox">
  <meta property="og:locale" content="${lang?'en_US':'zh_CN'}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${base}assets/social.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(info).replaceAll('<','\\u003c')}</script>
  <script>try{const theme=localStorage.getItem('tenonbox.web.theme');if(theme==='dark'||theme==='light')document.documentElement.dataset.theme=theme}catch{}</script>
  <link rel="preload" href="${assets}manrope-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${assets}site.css">
  <script src="${assets}site.js" defer></script>
</head>
<body>
  ${header(t,home,guide,other,isGuide)}
  <main id="main">${isGuide?instructions(t,home):landing(t,assets,guide)}</main>
  <footer><div class="wrap">
    <a class="brand" href="${home}">${brand}</a>
    <div class="foot-links">
      <a href="${github}">${t.footer[0]}</a>
      <a href="${release}">${t.footer[1]}</a>
      <a href="${github}/issues">${t.footer[2]}</a>
      <a href="${github}/blob/main/LICENSE">Apache 2.0</a>
      <a href="https://cearl.cc/privacy/${lang?'#en':''}">${t.footer[3]}</a>
    </div>
    <a href="https://cearl.cc/">Cearl ${icon('out')}</a>
  </div></footer>
  <div role="status" class="status" hidden></div>
</body></html>`
}

await rm(output,{recursive:true,force:true})
const assets = join(output,'assets')
await mkdir(assets,{recursive:true})
const files = ['site.css','site.js','assembly.svg','social.png','../public/tenon.svg','../public/fonts/manrope-latin.woff2','../public/fonts/Manrope-OFL.txt']
for(const file of files) await cp(join(root,file),join(assets,file.split('/').at(-1)))
const urls = []
for(const t of [zh,en]) {
  const prefix = t===zh ? '' : 'en/'
  for(const [name] of t.screens) {
    const file = name + (prefix?'-en':'-zh') + '.webp'
    await cp(join(root,'images',file),join(assets,file))
  }
  for(const page of ['','guide/']){
    const folder = join(output, prefix, page)
    urls.push(base + prefix + page)
    await mkdir(folder,{recursive:true})
    await writeFile(join(folder,'index.html'),render(t,!!page)+'\n')
  }
}
await writeFile(join(output,'robots.txt'),`User-agent: *
Allow: /
Sitemap: ${base}sitemap.xml
`)
await writeFile(join(output,'sitemap.xml'),`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url=>'  <url><loc>'+url+'</loc></url>').join('\n')}
</urlset>
`)
await writeFile(join(output,'llms.txt'),`# TenonBox

> ${en.description}

- [中文官网](${base})
- [English](${base}en/)
- [上手指南](${base}guide/)
- [Quickstart](${base}en/guide/)
- [Repository](${github})
- [Architecture](${docs('ARCHITECTURE')})
- [License](${github}/blob/main/LICENSE)
`)
console.log('TenonBox website ·', urls.length, 'pages at', base)
