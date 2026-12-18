import { esc } from '../utils/api';

export interface NavItem {
  id: string;
  label: string;
  iconSvg: string;
}

export interface ShellUser {
  id: number;
  email: string;
  role: string;
  full_name: string;
  avatar_url?: string;
}

export interface ShellNotification {
  id: number;
  category: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface ShellAlertBanner {
  id: string;
  type: 'warning' | 'info' | 'success' | 'error';
  title: string;
  message: string;
  actionLabel?: string;
  actionTab?: string;
}

export function renderAppShell(params: {
  user: ShellUser;
  navItems: NavItem[];
  activeTab: string;
  breadcrumbs: string[];
  notifications: ShellNotification[];
  sidebarCollapsed: boolean;
  darkMode: boolean;
  searchQuery: string;
  canGoBack: boolean;
  backLabel: string;
  alertBanner: ShellAlertBanner | null;
  bodyHtml: string;
}): string {
  const unreadCount = params.notifications.filter((n) => !n.is_read).length;
  const roleLabel = params.user.role.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const initials = params.user.full_name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'MV';

  const alertPalette = params.alertBanner
    ? params.alertBanner.type === 'warning'
      ? 'bg-amber-50/95 dark:bg-amber-950/45 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'
      : params.alertBanner.type === 'error'
      ? 'bg-red-50/95 dark:bg-red-950/45 border-red-200 dark:border-red-800 text-red-900 dark:text-red-100'
      : 'bg-sky-50/95 dark:bg-sky-950/45 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-100'
    : '';

  return `
    <div class="min-h-screen flex mv-workspace-bg text-slate-900 dark:text-slate-100">
      <div id="mv-sidebar-backdrop" class="fixed inset-0 bg-slate-950/50 mv-glass z-30 hidden lg:hidden"></div>

      <!-- Deep Navy Collapsible Sidebar -->
      <aside id="mv-sidebar" class="fixed lg:sticky top-0 left-0 z-40 h-screen flex flex-col mv-sidebar-navy text-white border-r border-white/10 shadow-2xl transition-all duration-200 ${
        params.sidebarCollapsed ? 'w-20' : 'w-64'
      } -translate-x-full lg:translate-x-0">
        <!-- Brand Header -->
        <div class="px-4 pt-5 pb-4 flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
          <a href="#" id="mv-brand-home" class="flex items-center gap-3 overflow-hidden" title="Return to Dashboard">
            <span class="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center shadow-lg shadow-sky-500/25 shrink-0">
              <svg class="w-6 h-6 text-white" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
                <path d="M11 8h2v3h3v2h-3v3h-2v-3H8v-2h3V8z" fill="#071A36"/>
              </svg>
            </span>
            ${
              params.sidebarCollapsed
                ? ''
                : `<div class="min-w-0">
                     <div class="text-lg font-extrabold tracking-tight text-white leading-none">MediVault</div>
                     <div class="text-[11px] text-sky-200/80 mt-1 truncate">Your Health, Our Priority</div>
                   </div>`
            }
          </a>
          <button id="mv-toggle-sidebar" type="button" title="Toggle Sidebar" class="p-1.5 rounded-lg text-sky-200/80 hover:text-white hover:bg-white/10 hidden lg:inline-flex shrink-0">
            <svg class="w-4 h-4 transition-transform ${params.sidebarCollapsed ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
        </div>

        <!-- Portal Badge -->
        <div class="px-4 pt-3 pb-1 shrink-0">
          <div class="${params.sidebarCollapsed ? 'text-center px-1' : 'px-2.5'} py-1.5 rounded-lg bg-white/6 border border-white/10 text-[11px] font-semibold tracking-wide text-sky-200/90 truncate">
            ${params.sidebarCollapsed ? esc(roleLabel.slice(0, 3).toUpperCase()) : `${esc(roleLabel)} Portal`}
          </div>
        </div>

        <!-- Navigation Links -->
        <nav class="flex-1 overflow-y-auto px-3 py-3 space-y-1.5">
          ${params.navItems
            .map((item) => {
              const active = item.id === params.activeTab;
              return `
                <button type="button" data-nav-tab="${esc(item.id)}"
                  class="w-full flex items-center ${params.sidebarCollapsed ? 'justify-center px-2' : 'gap-3 px-3.5'} py-2.5 rounded-xl text-[13.5px] font-semibold transition-all whitespace-nowrap ${
                    active
                      ? 'mv-nav-active text-white'
                      : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                  }">
                  <span class="shrink-0 w-5 h-5 flex items-center justify-center">${item.iconSvg}</span>
                  ${params.sidebarCollapsed ? '' : `<span class="truncate">${esc(item.label)}</span>`}
                </button>
              `;
            })
            .join('')}
        </nav>

        <!-- Bottom Pinned User Profile & Logout Card -->
        <div class="p-3 border-t border-white/10 space-y-2 shrink-0">
          ${
            params.sidebarCollapsed
              ? `<button type="button" id="mv-sidebar-home" title="Home Page" class="w-full flex items-center justify-center p-2.5 rounded-xl text-blue-100/80 hover:bg-white/10 hover:text-white transition-colors">
                   <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
                 </button>
                 <button type="button" id="mv-sidebar-logout" title="Logout" class="w-full flex items-center justify-center p-2.5 rounded-xl border border-white/15 text-blue-100/90 hover:bg-red-500/20 hover:border-red-400/40 transition-colors">
                   <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                 </button>`
              : `<div class="rounded-2xl bg-white/7 border border-white/12 p-3 space-y-3">
                   <div class="flex items-center gap-3">
                     ${
                       params.user.avatar_url
                         ? `<img src="${esc(params.user.avatar_url)}" alt="${esc(params.user.full_name)}" referrerpolicy="no-referrer" class="w-10 h-10 rounded-full object-cover border border-sky-300/40 shrink-0" />`
                         : `<span class="w-10 h-10 rounded-full bg-gradient-to-br from-sky-400/30 to-blue-500/40 border border-sky-300/40 text-white text-xs font-bold flex items-center justify-center shrink-0">${esc(initials)}</span>`
                     }
                     <div class="min-w-0 flex-1">
                       <div class="text-sm font-bold text-white truncate">${esc(params.user.full_name)}</div>
                       <div class="text-xs text-sky-200/75 truncate">${esc(roleLabel)}</div>
                     </div>
                   </div>
                   <div class="grid grid-cols-2 gap-2">
                     <button type="button" id="mv-sidebar-home" class="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/12 text-xs font-semibold text-blue-100 transition-colors">
                       <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
                       <span>Home</span>
                     </button>
                     <button type="button" id="mv-sidebar-logout" class="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-red-500/25 hover:border-red-400/40 text-xs font-semibold text-white transition-colors">
                       <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                       <span>Logout</span>
                     </button>
                   </div>
                 </div>`
          }
        </div>
      </aside>

      <!-- Main Workspace -->
      <div class="flex-1 flex flex-col min-w-0">
        <header class="sticky top-0 z-20 h-16 bg-white/75 dark:bg-slate-900/85 mv-glass border-b border-blue-100/80 dark:border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <button type="button" id="mv-mobile-menu-btn" class="lg:hidden p-2 rounded-xl bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-sm">
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
            </button>

            <button type="button" id="mv-back-btn"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 shadow-xs"
              title="${esc(params.backLabel)}">
              <svg class="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
              <span>${esc(params.canGoBack ? 'Back' : 'Home')}</span>
            </button>

            <div class="relative hidden md:block flex-1 max-w-md">
              <input id="mv-global-search" type="search" value="${esc(params.searchQuery)}" placeholder="Search services, records, IDs..."
                class="w-full pl-10 pr-4 py-2 text-sm rounded-xl border border-blue-100 dark:border-slate-700 bg-white/95 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <svg class="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            </div>

            <nav aria-label="Breadcrumb" class="hidden xl:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate pl-2">
              ${params.breadcrumbs
                .map((b, idx) =>
                  idx === params.breadcrumbs.length - 1
                    ? `<span class="font-semibold text-blue-700 dark:text-sky-400 truncate">${esc(b)}</span>`
                    : `<span>${esc(b)}</span><span class="text-slate-300 dark:text-slate-600">/</span>`,
                )
                .join('')}
            </nav>
          </div>

          <div class="flex items-center gap-2.5 shrink-0">
            <button type="button" id="mv-theme-toggle" title="Toggle Dark Mode"
              class="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors shadow-xs">
              ${
                params.darkMode
                  ? `<svg class="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`
                  : `<svg class="w-4 h-4 text-slate-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`
              }
            </button>

            <div class="relative">
              <button type="button" id="mv-notif-btn" title="Notifications"
                class="relative p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors shadow-xs">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
                ${
                  unreadCount > 0
                    ? `<span class="absolute -top-1.5 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums">${unreadCount}</span>`
                    : ''
                }
              </button>
              <div id="mv-notif-menu" class="hidden absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 shadow-2xl z-50 overflow-hidden">
                <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span class="text-sm font-bold">Notifications</span>
                  <button type="button" id="mv-mark-notifs-read" class="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline">Mark all read</button>
                </div>
                <div class="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  ${
                    params.notifications.length === 0
                      ? `<div class="p-6 text-center text-sm text-slate-500">No notifications yet.</div>`
                      : params.notifications
                          .map(
                            (n) => `
                            <div class="px-4 py-3 ${n.is_read ? 'opacity-75' : 'bg-blue-50/50 dark:bg-blue-950/25'}">
                              <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-0.5">
                                <span class="font-semibold text-blue-600 dark:text-sky-400">${esc(n.category.toUpperCase())}</span>
                                <span class="tabular-nums">${esc(n.created_at.slice(0, 16).replace('T', ' '))}</span>
                              </div>
                              <div class="text-sm font-semibold text-slate-900 dark:text-white">${esc(n.title)}</div>
                              <p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">${esc(n.message)}</p>
                            </div>
                          `,
                          )
                          .join('')
                  }
                </div>
              </div>
            </div>

            <div class="relative">
              <button type="button" id="mv-profile-btn" class="flex items-center gap-2 p-1 rounded-full bg-white dark:bg-slate-800 border border-blue-100 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700 transition-colors shadow-xs">
                ${
                  params.user.avatar_url
                    ? `<img src="${esc(params.user.avatar_url)}" alt="${esc(params.user.full_name)}" referrerpolicy="no-referrer" class="w-8 h-8 rounded-full object-cover" />`
                    : `<span class="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 to-sky-500 text-white text-xs font-bold flex items-center justify-center">${esc(initials)}</span>`
                }
              </button>
              <div id="mv-profile-menu" class="hidden absolute right-0 mt-2 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 shadow-2xl z-50 p-2.5">
                <div class="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
                  <div class="text-sm font-bold truncate">${esc(params.user.full_name)}</div>
                  <div class="text-xs text-slate-500 truncate">${esc(params.user.email)}</div>
                  <div class="text-[11px] font-semibold text-blue-600 dark:text-sky-400 mt-0.5">${esc(roleLabel)} Portal</div>
                </div>
                <button type="button" id="mv-menu-home" class="w-full text-left px-3 py-2 mt-1.5 rounded-xl text-sm text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-slate-800 font-medium">
                  Return to Home Page
                </button>
                <button type="button" id="mv-menu-logout" class="w-full text-left px-3 py-2 rounded-xl text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium">
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        </header>

        <!-- Portal Body -->
        <main id="mv-main-content" class="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto mv-fade-in">
          ${
            params.alertBanner
              ? `<div id="mv-inline-alert" role="alert" class="mb-6 px-4 py-3.5 rounded-2xl border shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${alertPalette}">
                   <div class="flex items-start gap-3">
                     <svg class="w-5 h-5 shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                     <div>
                       <div class="text-xs font-bold">${esc(params.alertBanner.title)}</div>
                       <div class="text-xs mt-0.5">${esc(params.alertBanner.message)}</div>
                     </div>
                   </div>
                   <div class="flex items-center gap-2 shrink-0">
                     ${
                       params.alertBanner.actionLabel && params.alertBanner.actionTab
                         ? `<button type="button" data-alert-nav="${esc(params.alertBanner.actionTab)}" class="px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-current/20 text-xs font-semibold hover:opacity-90 whitespace-nowrap">${esc(params.alertBanner.actionLabel)}</button>`
                         : ''
                     }
                     <button type="button" id="mv-dismiss-inline-alert" class="px-2 py-1 text-base leading-none opacity-70 hover:opacity-100" aria-label="Dismiss alert">&times;</button>
                   </div>
                 </div>`
              : ''
          }
          ${params.bodyHtml}
        </main>
      </div>
    </div>
  `;
}
