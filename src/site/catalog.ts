// 价格使用美元分。新站首次开户时写入，已有商品在后台维护。
export const plans = [
  { id: 'spark', name: 'Spark', price: 900, credits: 100, interval: 'once' },
  { id: 'studio-month', name: 'Studio', price: 1900, credits: 300, interval: 'month' },
  { id: 'studio-year', name: 'Studio', price: 19000, credits: 3600, interval: 'year' },
] as const

export const defaults = { signupCredits: 30, signupDays: 30, submissionPrice: 500 }
