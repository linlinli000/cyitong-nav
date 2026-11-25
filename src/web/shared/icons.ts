/** 运行期按名取用的图标；字形来自 Layout 注入的 symbol sprite，组件只写 <use href> */
export const RUNTIME_ICON_NAMES = ['search', 'history', 'x', 'logo', 'plus', 'pin', 'chevron-right', 'upload'] as const;

/** 只在 SSR 静态引用，同样要进 sprite */
export const STATIC_ICON_NAMES = ['github', 'googlechrome', 'microsoftedge'] as const;

export function iconEl(name: string, cls: string, extra = ''): string {
  return `<svg class="${cls}" aria-hidden="true"${extra}><use href="#icon-${name}"/></svg>`;
}
