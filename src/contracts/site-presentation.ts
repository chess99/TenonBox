// These types are public contracts, not a deployment configuration.
export type Theme = 'light' | 'dark'
export type DiscoveryLocale = 'en' | 'zh-CN'
export type SitePresentation = {
  brand: string
  brandZh: string
  defaultTheme: Theme
  discoveryLocale: DiscoveryLocale
  noticeLive: boolean
  noticeEn: string
  noticeZh: string
  listPageSize: 10 | 20 | 40
}

export type PublicSite = Pick<SitePresentation, 'brand' | 'brandZh' | 'defaultTheme' | 'discoveryLocale'> & {
  notice?: { en: string; zh: string }
}

export type SiteEditor = { revision: number; values: SitePresentation; defaults: SitePresentation }
