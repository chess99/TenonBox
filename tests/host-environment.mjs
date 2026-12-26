// 只传递启动本机运行时所需的系统项。业务地址、密钥和数据库路径由每个场景显式提供。
const allowed = new Set([
  'path', 'pathext', 'systemroot', 'windir', 'comspec', 'home', 'userprofile', 'localappdata', 'appdata',
  'temp', 'tmp', 'tmpdir', 'lang', 'tz', 'systemdrive', 'programfiles', 'programfiles(x86)',
  'wrangler_log_path', 'wrangler_registry_path',
])

export function hostEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase())))
}
