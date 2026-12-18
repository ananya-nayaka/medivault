import './index.css';
import { apiFetch, clearAuthToken, showToast } from './utils/api';
import { signOutFirebase, subscribeFirebaseAuth, syncQrTokenToFirestore } from './utils/firebaseVault';
import { renderAppShell, type NavItem, type ShellAlertBanner, type ShellNotification, type ShellUser } from './components/shell';
import { bindLandingEvents, renderLandingPage, type AuthSession } from './views/landing';
import { bindPatientEvents, PATIENT_NAV, renderPatientView, type PatientOverviewData } from './views/patient';
import {
  bindDoctorEvents,
  DOCTOR_NAV,
  renderDoctorView,
  stopDoctorScanner,
  type AuthorizedPatientChart,
  type DoctorOverviewData,
} from './views/doctor';
import {
  ADMIN_NAV,
  bindAdminEvents,
  bindHospitalEvents,
  bindLabEvents,
  bindPharmacyEvents,
  HOSPITAL_NAV,
  LAB_NAV,
  PHARMACY_NAV,
  renderAdminView,
  renderHospitalView,
  renderLabView,
  renderPharmacyView,
  type AdminData,
  type HospitalData,
  type LabData,
  type PharmacyData,
} from './views/portals';

interface AppState {
  user: ShellUser | null;
  darkMode: boolean;
  sidebarCollapsed: boolean;
  activeTab: string;
  navHistory: string[];
  dismissedAlerts: Set<string>;
  searchQuery: string;
  superAdminConfigured: boolean;
  notifications: ShellNotification[];
  portalData: unknown;
  doctorChart: AuthorizedPatientChart | null;
  firebaseAuthReady: boolean;
  firebaseEmail: string | null;
}

const state: AppState = {
  user: null,
  darkMode: false,
  sidebarCollapsed: false,
  activeTab: 'dashboard',
  navHistory: [],
  dismissedAlerts: new Set<string>(),
  searchQuery: '',
  superAdminConfigured: false,
  notifications: [],
  portalData: null,
  doctorChart: null,
  firebaseAuthReady: false,
  firebaseEmail: null,
};

function syncThemeClass(): void {
  document.documentElement.classList.toggle('dark', state.darkMode);
}

function navigateToTab(nextTab: string): void {
  if (nextTab === state.activeTab) return;
  state.navHistory.push(state.activeTab);
  state.activeTab = nextTab;
  render();
}

function computeAlertBanner(): ShellAlertBanner | null {
  if (!state.user || !state.portalData) return null;

  if (state.user.role === 'patient') {
    const d = state.portalData as PatientOverviewData;
    const pendingCount = d.consents.filter((c) => c.status === 'Pending').length;
    const key = `patient-consent-${pendingCount}`;
    if (pendingCount > 0 && !state.dismissedAlerts.has(key)) {
      return {
        id: key,
        type: 'warning',
        title: `${pendingCount} Pending Clinical Access Request${pendingCount > 1 ? 's' : ''}`,
        message: 'A healthcare provider is requesting permission to view your medical records. Review and approve or reject.',
        actionLabel: 'Review Consent',
        actionTab: 'consent',
      };
    }
  } else if (state.user.role === 'doctor') {
    const d = state.portalData as DoctorOverviewData;
    const pendingCount = d.consents.filter((c) => c.status === 'Pending').length;
    const key = `doctor-consent-${pendingCount}`;
    if (pendingCount > 0 && !state.dismissedAlerts.has(key)) {
      return {
        id: key,
        type: 'info',
        title: `${pendingCount} Awaiting Patient Approval`,
        message: 'Patient charts remain locked until the patient approves your consent request.',
        actionLabel: 'View Requests',
        actionTab: 'patients',
      };
    }
  } else if (state.user.role === 'laboratory') {
    const d = state.portalData as LabData;
    const pendingCount = d.requests.filter((r) => r.status === 'Pending').length;
    const key = `lab-pending-${pendingCount}`;
    if (pendingCount > 0 && !state.dismissedAlerts.has(key)) {
      return {
        id: key,
        type: 'info',
        title: `${pendingCount} New Lab Test Order${pendingCount > 1 ? 's' : ''}`,
        message: 'New diagnostic test orders are waiting in your laboratory queue.',
      };
    }
  }
  return null;
}

async function fetchPortalData(): Promise<void> {
  if (!state.user) return;
  const role = state.user.role;
  if (role === 'patient') {
    const d = await apiFetch<PatientOverviewData>('/api/patient/overview');
    state.portalData = d;
    state.notifications = (d.notifications as unknown as ShellNotification[]) || [];
    if (
      state.firebaseAuthReady &&
      state.firebaseEmail &&
      d.activeQr?.token_id &&
      d.profile?.patient_uid
    ) {
      void syncQrTokenToFirestore({
        tokenId: d.activeQr.token_id,
        patientUid: d.profile.patient_uid,
        patientName: d.profile.full_name || state.user.full_name,
        bloodGroup: d.profile.blood_group || 'O+',
        allergies: d.profile.allergies || '',
        emergencyContact: [d.profile.emergency_contact_name, d.profile.emergency_contact_phone]
          .filter(Boolean)
          .join(' '),
        mode: d.activeQr.mode === 'emergency' ? 'emergency' : 'standard',
        expiresAt: d.activeQr.expires_at,
      }).catch((err) => console.warn('QR Cloud Firestore sync skipped:', err));
    }
  } else if (role === 'doctor') {
    state.portalData = await apiFetch<DoctorOverviewData>('/api/doctor/overview');
  } else if (role === 'hospital') {
    state.portalData = await apiFetch<HospitalData>('/api/hospital/overview');
  } else if (role === 'laboratory') {
    state.portalData = await apiFetch<LabData>('/api/laboratory/overview');
  } else if (role === 'pharmacy') {
    state.portalData = await apiFetch<PharmacyData>('/api/pharmacy/overview');
  } else if (role === 'super_admin') {
    state.portalData = await apiFetch<AdminData>('/api/admin/overview');
  }
}

function getNavForRole(role: string): NavItem[] {
  switch (role) {
    case 'patient':
      return PATIENT_NAV;
    case 'doctor':
      return DOCTOR_NAV;
    case 'hospital':
      return HOSPITAL_NAV;
    case 'laboratory':
      return LAB_NAV;
    case 'pharmacy':
      return PHARMACY_NAV;
    case 'super_admin':
      return ADMIN_NAV;
    default:
      return [];
  }
}

function render(): void {
  syncThemeClass();
  const root = document.getElementById('app');
  if (!root) return;

  if (!state.user) {
    root.innerHTML = renderLandingPage({
      darkMode: state.darkMode,
      superAdminConfigured: state.superAdminConfigured,
    });
    bindLandingEvents({
      darkMode: state.darkMode,
      superAdminConfigured: state.superAdminConfigured,
      onToggleTheme: () => {
        state.darkMode = !state.darkMode;
        render();
      },
      onRerenderLanding: () => render(),
      onAuthenticated: async (session: AuthSession) => {
        try {
          state.user = session.user;
          if (session.user.role === 'super_admin') {
            state.superAdminConfigured = true;
          }
          state.activeTab = 'dashboard';
          state.navHistory = [];
          state.doctorChart = null;
          await fetchPortalData();
          render();
        } catch (err) {
          state.user = null;
          state.portalData = null;
          render();
          throw err;
        }
      },
    });
    return;
  }

  const navItems = getNavForRole(state.user.role);
  const activeNav = navItems.find((n) => n.id === state.activeTab) || navItems[0];
  const roleTitle = state.user.role.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const alertBanner = computeAlertBanner();

  let bodyHtml = '';
  if (state.user.role === 'patient') {
    bodyHtml = renderPatientView(state.portalData as PatientOverviewData, state.activeTab, state.searchQuery);
  } else if (state.user.role === 'doctor') {
    bodyHtml = renderDoctorView(state.portalData as DoctorOverviewData, state.activeTab, state.doctorChart, state.searchQuery);
  } else if (state.user.role === 'hospital') {
    bodyHtml = renderHospitalView(state.portalData as HospitalData, state.activeTab, state.searchQuery);
  } else if (state.user.role === 'laboratory') {
    bodyHtml = renderLabView(state.portalData as LabData, state.activeTab);
  } else if (state.user.role === 'pharmacy') {
    bodyHtml = renderPharmacyView(state.portalData as PharmacyData, state.activeTab);
  } else if (state.user.role === 'super_admin') {
    const adminFallback: AdminData = {
      counts: {},
      users: [],
      auditLogs: [],
      hospitals: [],
      laboratories: [],
      pharmacies: [],
    };
    bodyHtml = renderAdminView((state.portalData as AdminData) || adminFallback, state.activeTab, state.searchQuery);
  }

  const canGoBack = state.navHistory.length > 0 || state.activeTab !== 'dashboard';
  const backLabel =
    state.navHistory.length > 0
      ? 'Return to previous view'
      : state.activeTab !== 'dashboard'
      ? 'Back to Dashboard'
      : 'Return to Home Page';

  root.innerHTML = renderAppShell({
    user: state.user,
    navItems,
    activeTab: state.activeTab,
    breadcrumbs: ['MediVault', `${roleTitle} Portal`, activeNav?.label || 'Dashboard'],
    notifications: state.notifications,
    sidebarCollapsed: state.sidebarCollapsed,
    darkMode: state.darkMode,
    searchQuery: state.searchQuery,
    canGoBack,
    backLabel,
    alertBanner,
    bodyHtml,
  });

  bindShellEvents(alertBanner);
  bindPortalEvents();
}

function bindShellEvents(alertBanner: ShellAlertBanner | null): void {
  const goHome = async () => {
    await stopDoctorScanner();
    await signOutFirebase().catch(() => {});
    clearAuthToken();
    state.user = null;
    state.portalData = null;
    state.doctorChart = null;
    state.navHistory = [];
    state.searchQuery = '';
    try {
      const status = await apiFetch<{ superAdminConfigured: boolean }>('/api/auth/admin-setup-status');
      state.superAdminConfigured = status.superAdminConfigured;
    } catch {
      // keep current
    }
    showToast('Returned to MediVault Home Page', 'info', 'Home');
    render();
  };

  document.getElementById('mv-brand-home')?.addEventListener('click', (e) => {
    e.preventDefault();
    navigateToTab('dashboard');
  });

  document.getElementById('mv-back-btn')?.addEventListener('click', async () => {
    await stopDoctorScanner();
    if (state.navHistory.length > 0) {
      state.activeTab = state.navHistory.pop() || 'dashboard';
      render();
    } else if (state.activeTab !== 'dashboard') {
      state.activeTab = 'dashboard';
      render();
    } else {
      await goHome();
    }
  });

  document.getElementById('mv-toggle-sidebar')?.addEventListener('click', () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    render();
  });

  const sidebar = document.getElementById('mv-sidebar');
  const backdrop = document.getElementById('mv-sidebar-backdrop');
  document.getElementById('mv-mobile-menu-btn')?.addEventListener('click', () => {
    sidebar?.classList.remove('-translate-x-full');
    backdrop?.classList.remove('hidden');
  });
  backdrop?.addEventListener('click', () => {
    sidebar?.classList.add('-translate-x-full');
    backdrop?.classList.add('hidden');
  });

  document.getElementById('mv-theme-toggle')?.addEventListener('click', () => {
    state.darkMode = !state.darkMode;
    render();
  });

  document.getElementById('mv-notif-btn')?.addEventListener('click', () => {
    document.getElementById('mv-notif-menu')?.classList.toggle('hidden');
    document.getElementById('mv-profile-menu')?.classList.add('hidden');
  });

  document.getElementById('mv-profile-btn')?.addEventListener('click', () => {
    document.getElementById('mv-profile-menu')?.classList.toggle('hidden');
    document.getElementById('mv-notif-menu')?.classList.add('hidden');
  });

  document.getElementById('mv-mark-notifs-read')?.addEventListener('click', async () => {
    await apiFetch('/api/patient/notifications/read-all', { method: 'POST' });
    state.notifications = state.notifications.map((n) => ({ ...n, is_read: 1 }));
    render();
  });

  if (alertBanner) {
    document.getElementById('mv-dismiss-inline-alert')?.addEventListener('click', () => {
      state.dismissedAlerts.add(alertBanner.id);
      render();
    });
    document.querySelector<HTMLElement>('[data-alert-nav]')?.addEventListener('click', (e) => {
      const targetTab = (e.currentTarget as HTMLElement).dataset.alertNav;
      if (targetTab) navigateToTab(targetTab);
    });
  }

  const searchInput = document.getElementById('mv-global-search') as HTMLInputElement | null;
  searchInput?.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    const pos = searchInput.selectionStart || 0;
    render();
    const nextInput = document.getElementById('mv-global-search') as HTMLInputElement | null;
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll<HTMLElement>('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await stopDoctorScanner();
      navigateToTab(btn.dataset.navTab || 'dashboard');
    });
  });

  document.getElementById('mv-sidebar-home')?.addEventListener('click', () => void goHome());
  document.getElementById('mv-menu-home')?.addEventListener('click', () => void goHome());
  document.getElementById('mv-sidebar-logout')?.addEventListener('click', () => void goHome());
  document.getElementById('mv-menu-logout')?.addEventListener('click', () => void goHome());
}

function bindPortalEvents(): void {
  if (!state.user) return;
  const refresh = async () => {
    await fetchPortalData();
    render();
  };

  if (state.user.role === 'patient') {
    bindPatientEvents({
      data: state.portalData as PatientOverviewData,
      tab: state.activeTab,
      onNavigateTab: navigateToTab,
      onRefresh: refresh,
    });
  } else if (state.user.role === 'doctor') {
    bindDoctorEvents({
      data: state.portalData as DoctorOverviewData,
      tab: state.activeTab,
      selectedChart: state.doctorChart,
      onNavigateTab: async (t) => {
        await stopDoctorScanner();
        navigateToTab(t);
      },
      onLoadPatientChart: async (patientId) => {
        try {
          state.doctorChart = await apiFetch<AuthorizedPatientChart>(`/api/doctor/patients/${patientId}/chart`);
          navigateToTab('chart');
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Unable to open patient chart', 'error', 'Access Denied');
        }
      },
      onRefresh: refresh,
    });
  } else if (state.user.role === 'hospital') {
    bindHospitalEvents(state.portalData as HospitalData, state.activeTab, refresh);
  } else if (state.user.role === 'laboratory') {
    bindLabEvents(refresh);
  } else if (state.user.role === 'pharmacy') {
    bindPharmacyEvents(state.portalData as PharmacyData, refresh);
  } else if (state.user.role === 'super_admin') {
    bindAdminEvents(state.portalData as AdminData, state.activeTab, refresh);
  }
}

async function bootstrap(): Promise<void> {
  subscribeFirebaseAuth(({ authReady, user }) => {
    state.firebaseAuthReady = authReady;
    state.firebaseEmail = user?.email?.toLowerCase() || null;
  });
  try {
    const status = await apiFetch<{ superAdminConfigured: boolean }>('/api/auth/admin-setup-status');
    state.superAdminConfigured = status.superAdminConfigured;
  } catch {
    state.superAdminConfigured = false;
  }
  render();
}

void bootstrap();
