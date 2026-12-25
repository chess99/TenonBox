// 由 scripts/generate-modules.mjs 生成。
export const installedModules: readonly string[] = ["billing","affiliate","agents","ai","content","showcase","support"]
export const installed = (name: string) => installedModules.includes(name)
