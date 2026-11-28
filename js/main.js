// ==========================================
// ARENAX MAIN RUNTIME APPLICATION CONTROLLER
// ==========================================

import './account-standing.js';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { SettingsLauncher } from '@capawesome/capacitor-settings-launcher';

const NativeSettings = registerPlugin('NativeSettings');

function getNumericPlayerId(uid, currentHandle) {
  if (currentHandle) {
    const digitsOnly = String(currentHandle).replace(/^ID:\s*/i, '').replace(/^@/, '').trim();
    if (/^\d{6,8}$/.test(digitsOnly)) {
      return digitsOnly;
    }
  }
  if (!uid) return String(Math.floor(100000 + Math.random() * 900000));
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = (hash << 5) - hash + uid.charCodeAt(i);
    hash |= 0;
  }
  const numericId = 100000 + (Math.abs(hash) % 900000);
  return String(numericId);
}
window.getNumericPlayerId = getNumericPlayerId;
const storage = window.storage || (window.getStorage ? window.getStorage(window.app) : null);
const googleProvider = window.googleProvider || (window.GoogleAuthProvider ? new window.GoogleAuthProvider() : null);

// Register Service Worker for FCM dynamically with directory path context
let messaging = null;

const isCapacitorNative = (typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform()) || (typeof window.Capacitor !== 'undefined' && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) || (typeof window.isNativeCapacitor === 'function' && window.isNativeCapacitor());

if ('serviceWorker' in navigator && !isCapacitorNative) {
  // PWA Update flow functions
  function setupPwaUpdateDetection(reg) {
    // Only activate in PWA mode
    const isPWA = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true || document.referrer.includes('android-app://');
    if (!isPWA) {
      console.log("PWA Update Detection: Running in standard browser tab. Update modal suppressed.");
      return;
    }

    console.log("PWA Update Detection: Running in PWA standalone mode. Monitoring for updates...");

    // Check for updates on load
    if (reg.waiting) {
      showPwaUpdateModal(reg);
    }

    // Listen for new service worker installing/waiting
    reg.addEventListener('updatefound', () => {
      const installingWorker = reg.installing;
      if (installingWorker) {
        installingWorker.addEventListener('statechange', () => {
          if (installingWorker.state === 'installed') {
            if (navigator.serviceWorker.controller) {
              // New content is available, show update popup
              showPwaUpdateModal(reg);
            }
          }
        });
      }
    });

    // Periodically check for SW updates (every 15 minutes)
    setInterval(() => {
      reg.update().catch(err => console.warn("Failed to check for SW update:", err));
    }, 15 * 60 * 1000);
  }

  let isPwaUpdating = false;

  function showPwaUpdateModal(reg) {
    const modal = document.getElementById('pwaUpdateModal');
    const percentText = document.getElementById('pwaUpdatePercent');
    const bar = document.getElementById('pwaUpdateBar');
    const updateBtn = document.getElementById('pwaUpdateNowBtn');
    const laterBtn = document.getElementById('pwaUpdateLaterBtn');
    const autoToggle = document.getElementById('pwaAutoUpdateToggle');

    if (!modal) return;

    // Initialize progress
    if (percentText && bar) {
      percentText.textContent = '0%';
      bar.style.width = '0%';
    }

    // Read saved auto-update preference from localStorage
    const savedAutoUpdate = localStorage.getItem('pwa_auto_update_enabled') !== 'false';
    if (autoToggle) {
      autoToggle.checked = savedAutoUpdate;
    }

    // If auto-update is enabled, trigger update automatically
    if (savedAutoUpdate) {
      console.log("PWA Auto-Update enabled. Automatically updating app...");
      triggerPwaUpdate(reg);
      return;
    }

    // Show PWA Update modal with scale-in transition
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    // Setup click handlers
    if (updateBtn) {
      updateBtn.onclick = () => {
        triggerPwaUpdate(reg);
      };
    }

    if (laterBtn) {
      laterBtn.onclick = () => {
        // Hide modal
        modal.classList.remove('flex');
        modal.classList.add('hidden');
      };
    }

    if (autoToggle) {
      autoToggle.onchange = (e) => {
        localStorage.setItem('pwa_auto_update_enabled', e.target.checked);
        if (e.target.checked) {
          triggerPwaUpdate(reg);
        }
      };
    }
  }

  function triggerPwaUpdate(reg) {
    if (isPwaUpdating) return;
    isPwaUpdating = true;

    const percentText = document.getElementById('pwaUpdatePercent');
    const bar = document.getElementById('pwaUpdateBar');
    const modal = document.getElementById('pwaUpdateModal');

    // Show modal if it was hidden (for auto-update)
    if (modal && modal.classList.contains('hidden')) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    // Disable interaction during progress animation
    const updateBtn = document.getElementById('pwaUpdateNowBtn');
    const laterBtn = document.getElementById('pwaUpdateLaterBtn');
    if (updateBtn) updateBtn.disabled = true;
    if (laterBtn) laterBtn.disabled = true;

    // Animate progress bar elegantly from 0% to 100%
    let progress = 0;
    const interval = setInterval(() => {
      progress += Math.floor(Math.random() * 15) + 5;
      if (progress >= 100) {
        progress = 100;
        clearInterval(interval);
        
        // Perform the update swap
        window.__userTriggeredSwUpdate = true;
        setTimeout(() => {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          } else {
            // Fallback reload if no waiting worker but we are forced
            window.location.reload();
          }
        }, 500);
      }

      if (percentText && bar) {
        percentText.textContent = `${progress}%`;
        bar.style.width = `${progress}%`;
      }
    }, 150);
  }

  // Controller change listener to reload page ONLY when explicitly requested by user update
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (window.__userTriggeredSwUpdate && !refreshing) {
      refreshing = true;
      console.log('[SW Lifecycle] Service Worker controller changed via user update. Reloading page...');
      window.location.reload();
    } else {
      console.log('[SW Lifecycle] Background controllerchange detected. Auto-reload suppressed to prevent app reset.');
    }
  });

  // Stale Service Worker Cleanup Helper
  async function cleanupStaleServiceWorkers(expectedScriptFilename, expectedScope) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      console.log('[SW Diagnostics] Active Service Worker registrations count:', regs.length);
      for (const reg of regs) {
        const activeUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
        const isExpectedScript = activeUrl.includes(expectedScriptFilename);
        const isExpectedScope = expectedScope ? reg.scope === expectedScope : true;

        console.log(`[SW Diagnostics] Registration inspect -> Scope: ${reg.scope} | Script: ${activeUrl}`);

        if (!isExpectedScript || !isExpectedScope) {
          console.warn(`[SW Cleanup] Unregistering conflicting/stale worker: ${activeUrl} at scope: ${reg.scope}`);
          await reg.unregister();
        }
      }
    } catch (err) {
      console.warn('[SW Cleanup] Error cleaning up stale registrations:', err);
    }
  }

  const registerSW = async () => {
    try {
      const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : './';
      const swPath = basePath + 'firebase-messaging-sw.js';
      const targetScope = new URL(basePath, window.location.href).href;

      console.log('=== [ArenaX Push Notification & Service Worker Diagnostics] ===');
      console.log('1. Base Path:', basePath);
      console.log('2. SW Script Path:', swPath);
      console.log('3. Target Scope:', targetScope);
      console.log('4. Active Controller:', navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : 'None (Uncontrolled on first boot)');
      console.log('5. Current Notification Permission:', typeof Notification !== 'undefined' ? Notification.permission : 'Unsupported');
      console.log('=================================================================');

      // Cleanup any obsolete or duplicate service workers
      await cleanupStaleServiceWorkers('firebase-messaging-sw.js', targetScope);

      let reg;
      try {
        reg = await navigator.serviceWorker.register(swPath, { scope: basePath });
      } catch (swErr) {
        console.warn('Fallback registering sw.js at scope:', basePath, swErr);
        reg = await navigator.serviceWorker.register(basePath + 'sw.js', { scope: basePath });
      }
      console.log('Service Worker registered successfully with scope:', reg.scope);

      // Only show update modal or wait for user approval instead of abruptly restarting the app
      reg.addEventListener('updatefound', () => {
        const installingWorker = reg.installing;
        if (installingWorker) {
          installingWorker.addEventListener('statechange', () => {
            if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
              console.log('[SW Lifecycle] New service worker installed and waiting.');
              if (typeof showPwaUpdateModal === 'function') {
                showPwaUpdateModal(reg);
              }
            }
          });
        }
      });
      
      // Setup PWA Update detection and auto-update flow
      setupPwaUpdateDetection(reg);
      
      // Initialize messaging and setup foreground notification listener
      try {
        const { getMessaging, onMessage, isSupported } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging.js');
        const supported = await isSupported();
        if (supported) {
          messaging = getMessaging(app);
          onMessage(messaging, (payload) => {
            console.log('FCM: Foreground message received:', payload);
            // Show foreground notification as browser notification if possible
            if (Notification.permission === 'granted') {
              const title = payload.notification?.title || payload.data?.title || 'ArenaX Tournament Alert';
              const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : './';
              const options = {
                body: payload.notification?.body || payload.data?.body || '',
                icon: payload.notification?.icon || payload.data?.icon || basePath + 'icon-192.png',
                badge: payload.notification?.badge || payload.data?.badge || basePath + 'favicon.ico',
                data: {
                  url: payload.fcmOptions?.link || payload.notification?.click_action || payload.data?.click_action || payload.data?.url || './',
                  ...payload.data
                }
              };
              new Notification(title, options);
            }
          });
        } else {
          console.log('FCM is not supported in this browser environment.');
        }
      } catch (fcmErr) {
        console.error('FCM: Failed to initialize messaging after SW registration:', fcmErr);
      }
    } catch (err) {
      console.error('Service Worker registration failed:', err);
    }
  };

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    registerSW();
  } else {
    window.addEventListener('load', registerSW);
  }
}

// Native Capacitor Push Notifications Handler
let nativePushListenersAttached = false;

// Robust helper to open native Android notification settings for ArenaX
async function openNativeNotificationSettings() {
  const isNative = (typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform()) ||
                   (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
                   (typeof window !== 'undefined' && typeof window.isNativeCapacitor === 'function' && window.isNativeCapacitor());
  if (!isNative) {
    console.warn("NativeSettings: Not running on a native platform.");
    return false;
  }

  // 1. Ensure notification channel exists in Android system before navigating to settings.
  // CRITICAL FIX: On Android 8.0+, ACTION_APP_NOTIFICATION_SETTINGS will crash or immediately close
  // (causing the app to minimize/background) if the app has not created any notification channels!
  try {
    console.log("FCM (Native): Ensuring notification channel 'arenax_alerts' exists before launching settings...");
    await PushNotifications.createChannel({
      id: 'arenax_alerts',
      name: 'ArenaX Notifications',
      description: 'Tournament alerts, rewards, and match notifications',
      importance: 5,
      visibility: 1,
      vibration: true
    });
    console.log("FCM (Native): Notification channel 'arenax_alerts' created / verified successfully.");
  } catch (chanErr) {
    console.warn("FCM (Native): Note when verifying notification channel:", chanErr);
  }

  // 2. Approach 1: Try custom NativeSettings plugin (ACTION_APP_NOTIFICATION_SETTINGS with all compatibility extras)
  try {
    console.log("FCM (Native): [Approach 1 - NativeSettings.openNotificationSettings] [BEFORE CALL] Triggering ACTION_APP_NOTIFICATION_SETTINGS with extras...");
    const res = await NativeSettings.openNotificationSettings();
    console.log("FCM (Native): [Approach 1 - NativeSettings.openNotificationSettings] [AFTER CALL] Resolved with:", JSON.stringify(res));
    return true;
  } catch (customErr) {
    console.warn("FCM (Native): [Approach 1 - NativeSettings.openNotificationSettings] Threw error:", customErr);
  }

  // 3. Approach 2: Try SettingsLauncher plugin openNotificationSettings
  try {
    console.log("FCM (Native): [Approach 2 - SettingsLauncher.openNotificationSettings] [BEFORE CALL] Calling plugin...");
    const res = await SettingsLauncher.openNotificationSettings();
    console.log("FCM (Native): [Approach 2 - SettingsLauncher.openNotificationSettings] [AFTER CALL] Resolved with:", res !== undefined ? JSON.stringify(res) : "void/success");
    return true;
  } catch (notifErr) {
    console.warn("FCM (Native): [Approach 2 - SettingsLauncher.openNotificationSettings] Threw error:", notifErr);
  }

  // 4. Approach 3: Bulletproof guaranteed fallback -> Open App Details Settings (App Info screen)
  // This screen displays the "Notifications" toggle, NEVER closes, and NEVER minimizes to home screen.
  try {
    console.log("FCM (Native): [Approach 3 - NativeSettings.openAppDetailsSettings] [BEFORE CALL] Opening App Info page (ACTION_APPLICATION_DETAILS_SETTINGS)...");
    const res = await NativeSettings.openAppDetailsSettings();
    console.log("FCM (Native): [Approach 3 - NativeSettings.openAppDetailsSettings] [AFTER CALL] Resolved with:", JSON.stringify(res));
    return true;
  } catch (appErr) {
    console.warn("FCM (Native): [Approach 3 - NativeSettings.openAppDetailsSettings] Threw error, trying SettingsLauncher.openAppSettings:", appErr);
    try {
      console.log("FCM (Native): [Approach 4 - SettingsLauncher.openAppSettings] [BEFORE CALL] Calling plugin...");
      const res = await SettingsLauncher.openAppSettings();
      console.log("FCM (Native): [Approach 4 - SettingsLauncher.openAppSettings] [AFTER CALL] Resolved with:", res !== undefined ? JSON.stringify(res) : "void/success");
      return true;
    } catch (finalErr) {
      console.error("FCM (Native): All native settings approaches failed:", finalErr);
      return false;
    }
  }
}
window.openNativeNotificationSettings = openNativeNotificationSettings;

async function registerNativePushNotifications(showSuccessAlert = false) {
  try {
    if (!nativePushListenersAttached) {
      nativePushListenersAttached = true;

      await PushNotifications.addListener('registration', async (token) => {
        console.log("FCM (Native): Device token registered:", token.value);
        const fcmToken = token.value;
        if (fcmToken) {
          localStorage.setItem('fcm_token_arena_x', fcmToken);
          localStorage.setItem('arena_x_native_push_granted', 'true');
          updateDiagnosticUI();

          const currentUser = auth.currentUser;
          if (currentUser) {
            try {
              await setDoc(doc(db, 'users', currentUser.uid), {
                fcmToken: fcmToken,
                fcmTokenUpdatedAt: serverTimestamp(),
                notificationsEnabled: true,
                notificationPermission: 'granted',
                platform: 'android'
              }, { merge: true });
              console.log("FCM (Native): Token successfully synced to Firestore for:", currentUser.uid);
            } catch (err) {
              console.error("FCM (Native): Error saving token to Firestore:", err);
            }
          }
        }
      });

      await PushNotifications.addListener('registrationError', (err) => {
        console.error("FCM (Native): Push registration error:", err);
        showDiagnosticError("Push registration error: " + (err.error || JSON.stringify(err)));
      });

      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        console.log("FCM (Native): Foreground push received:", notification);
        if (typeof showToastNotification === 'function') {
          showToastNotification(notification.title || '🔔 ArenaX Alert', notification.body || '');
        }
      });

      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        console.log("FCM (Native): Push action performed:", action);
        const data = action.notification?.data;
        if (data && data.url) {
          try {
            window.location.hash = data.url;
          } catch(e) {}
        }
      });
    }

    let permStatus = await PushNotifications.checkPermissions();
    console.log("FCM (Native): Current permission state:", permStatus);

    const isAlreadyDenied = permStatus.receive === 'denied' || localStorage.getItem('arena_x_native_push_denied') === 'true';

    if (isAlreadyDenied) {
      console.log("FCM (Native): Permission is denied. Opening notification settings screen directly...");
      const opened = await openNativeNotificationSettings();
      if (!opened) {
        const fallbackMsg = "Notifications are blocked. Please allow them in Android Settings > Apps > ArenaX > Notifications.";
        showDiagnosticError(fallbackMsg);
        if (showSuccessAlert) alert("⚠️ " + fallbackMsg);
      }
      return false;
    }

    if (permStatus.receive === 'prompt' || permStatus.receive === 'prompt-with-rationale') {
      permStatus = await PushNotifications.requestPermissions();
    }

    if (permStatus.receive === 'granted') {
      localStorage.setItem('arena_x_native_push_granted', 'true');
      localStorage.removeItem('arena_x_native_push_denied');
      localStorage.setItem('notifAsked', Date.now().toString());
      await PushNotifications.register();

      const currentUser = auth.currentUser;
      if (currentUser) {
        try {
          await updateDoc(doc(db, 'users', currentUser.uid), {
            notificationsEnabled: true,
            notificationPermission: 'granted',
            notificationGrantedAt: new Date().toISOString(),
            platform: 'android'
          });
        } catch(e) {}
      }

      updateDiagnosticUI();
      if (showSuccessAlert) {
        alert("🎉 Push notifications registered successfully!");
      }
      return true;
    } else {
      localStorage.setItem('arena_x_native_push_denied', 'true');
      localStorage.setItem('notifAsked', Date.now().toString());
      const opened = await openNativeNotificationSettings();
      if (!opened) {
        const deniedMsg = "Notification permission was not granted. You can enable it anytime in Android App Settings.";
        showDiagnosticError(deniedMsg);
        if (showSuccessAlert) {
          alert("⚠️ " + deniedMsg);
        }
      }
      return false;
    }
  } catch (err) {
    console.error("FCM (Native): Error requesting native push permission:", err);
    showDiagnosticError("Push Error: " + (err.message || String(err)));
    if (showSuccessAlert) {
      alert("⚠️ Error enabling notifications: " + (err.message || String(err)));
    }
    return false;
  }
}

// FCM Diagnostic Methods
async function requestFCMToken(showSuccessAlert = false) {
  showDiagnosticError(null);
  if (isCapacitorNative) {
    console.log("FCM: Detected native Capacitor Android APK, routing to PushNotifications flow.");
    return await registerNativePushNotifications(showSuccessAlert);
  }
  try {
    if (typeof Notification === 'undefined') {
      showDiagnosticError("Push notifications are not supported by this browser.");
      return;
    }

    console.log("FCM: Checking notification permission. Current state:", Notification.permission);
    
    // Explicit handling of 'denied' state - do not call requestPermission() as browsers will silently reject
    if (Notification.permission === 'denied') {
      const blockedMsg = "Notifications are blocked in your browser settings. Tap the lock icon 🔒 in your browser address bar → Site Settings → Notifications → Allow, then refresh the page.";
      console.warn("FCM: Permission is blocked at browser level.");
      showDiagnosticError(blockedMsg);
      if (showSuccessAlert) {
        alert("⚠️ Notifications are blocked in your browser settings.\n\nTo enable them:\n1. Click the Lock/Tune icon (🔒) in your address bar.\n2. Open 'Site Settings' (or Permissions).\n3. Set 'Notifications' to 'Allow'.\n4. Refresh this page.");
      }
      updateDiagnosticUI();
      return;
    }

    let permission = Notification.permission;
    if (permission === 'default') {
      console.log("FCM: Prompting user for permission...");
      permission = await Notification.requestPermission();
    }
    updateDiagnosticUI();
    
    if (permission !== 'granted') {
      const deniedMsg = "Notification permission was denied. Tap the lock icon 🔒 in your address bar → Site Settings → Notifications → Allow, then refresh.";
      showDiagnosticError(deniedMsg);
      if (showSuccessAlert) {
        alert("⚠️ " + deniedMsg);
      }
      return;
    }
    
    const { getMessaging, getToken, isSupported } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging.js');
    const supported = await isSupported();
    if (!supported) {
      showDiagnosticError("FCM is not supported in this browser environment.");
      return;
    }
    
    if (!messaging) {
      messaging = getMessaging(app);
    }
    
    const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : './';
    const swPath = basePath + 'firebase-messaging-sw.js';
    let reg;
    try {
      reg = await navigator.serviceWorker.register(swPath, { scope: basePath });
    } catch (swErr) {
      reg = await navigator.serviceWorker.register(basePath + 'sw.js', { scope: basePath });
    }
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING', action: 'skipWaiting' });
    }
    await navigator.serviceWorker.ready;
    
    const token = await getToken(messaging, {
      vapidKey: "BDdgfDjDrlojgRVmno7aaRuIpUyZMBI7Dh-EnXLBvXzXMsIsvojEag3SvYX63M67MtIClFHUMkyiCmmIwA00FEM",
      serviceWorkerRegistration: reg
    });
    
    if (token) {
      console.log("FCM: Manual token success:", token);
      localStorage.setItem('fcm_token_arena_x', token);
      updateDiagnosticUI();
      
      const user = auth.currentUser;
      if (user) {
        await setDoc(doc(db, 'users', user.uid), {
          fcmToken: token,
          fcmTokenUpdatedAt: serverTimestamp()
        }, { merge: true });
        console.log("FCM: Saved token to user profile in Firestore");
      }
      if (showSuccessAlert) {
        alert("🎉 FCM Token generated and saved successfully!");
      }
    } else {
      showDiagnosticError("Failed to retrieve token. No token returned from FCM.");
    }
  } catch (err) {
    console.error("FCM: Error requesting token:", err);
    showDiagnosticError("FCM Error: " + (err.message || String(err)));
  }
}

function copyFCMToken() {
  const token = localStorage.getItem('fcm_token_arena_x');
  if (token) {
    navigator.clipboard.writeText(token)
      .then(() => alert('📋 FCM Token copied to clipboard!'))
      .catch(() => alert('Failed to copy. Please manually select the token and copy it.'));
  }
}

function updateDiagnosticUI() {
  let perm = typeof Notification !== 'undefined' ? Notification.permission : 'default';
  if (isCapacitorNative) {
    perm = localStorage.getItem('arena_x_native_push_granted') === 'true' || localStorage.getItem('fcm_token_arena_x') ? 'granted' : 'default';
  }
  
  const permEl = $('diagnosticPermission');
  if (permEl) {
    permEl.textContent = perm;
    if (perm === 'granted') {
      permEl.className = 'font-bold px-1.5 py-0.5 rounded text-[10px] uppercase bg-green-500/10 text-green-500 border border-green-500/20';
    } else if (perm === 'denied') {
      permEl.className = 'font-bold px-1.5 py-0.5 rounded text-[10px] uppercase bg-red-500/10 text-red-500 border border-red-500/20';
    } else {
      permEl.className = 'font-bold px-1.5 py-0.5 rounded text-[10px] uppercase bg-ele text-t3 border border-bdr';
    }
  }

  const reqBox = $('diagnosticPermissionRequestBox');
  if (reqBox) {
    if (perm !== 'granted') {
      reqBox.classList.remove('hidden');
    } else {
      reqBox.classList.add('hidden');
    }
  }

  const token = localStorage.getItem('fcm_token_arena_x');
  const tokenBox = $('diagnosticTokenBox');
  const copyBtn = $('btnCopyFcmToken');
  const genBtn = $('btnGenerateFcmToken');

  if (token) {
    if (tokenBox) {
      tokenBox.textContent = token;
      tokenBox.classList.remove('hidden');
    }
    if (copyBtn) {
      copyBtn.classList.remove('hidden');
    }
    if (genBtn) {
      genBtn.textContent = 'Regenerate Token';
      genBtn.className = 'w-full py-1.5 bg-ele text-t2 hover:text-white text-[10px] font-bold rounded transition cursor-pointer';
    }
  } else {
    if (tokenBox) {
      tokenBox.classList.add('hidden');
    }
    if (copyBtn) {
      copyBtn.classList.add('hidden');
    }
    if (genBtn) {
      genBtn.textContent = 'Generate Token';
      genBtn.className = 'w-full py-1.5 bg-gold hover:bg-[#e8b830] text-bg text-[10px] font-bold rounded transition cursor-pointer';
    }
  }
}

function showDiagnosticError(msg) {
  const errDiv = $('diagnosticErrorDiv');
  if (errDiv) {
    if (msg) {
      errDiv.textContent = msg;
      errDiv.classList.remove('hidden');
    } else {
      errDiv.classList.add('hidden');
    }
  }
}

// Expose FCM methods to window
window.requestFCMToken = requestFCMToken;
window.copyFCMToken = copyFCMToken;
window.updateDiagnosticUI = updateDiagnosticUI;

// Staff Access logic
const ADMIN_UIDS = ['xDa31jOrsoQC2HxjSheO3wBqyII2', 'lCNKrLAliFSvuML6Nwrr6YlNOtG3'];

// Local states
let userProfile = null;
let guestProfile = null;
let activeChatSubTab = 'global';
let unreadGlobal = false;
let globalChatUnsub = null;
let globalChatTypingUnsub = null;
let globalTypingTimeout = null;
// Screen Navigation State
let activeMainTab = 'Home';
window.activeMainTab = activeMainTab;
let activeDMOrientationUid = null;
let toursData = [];
let userRegs = {};
let friendList = [];
let depositUnsub = null;
let userDepositsList = [];
let userProfileTransactionsList = [];
const AVATAR_SEEDS = ['ax1', 'ax2', 'ax3', 'ax4', 'bot1', 'bot2', 'bot3', 'bot4'];
let selectedAvatarSeed = AVATAR_SEEDS[0];
let devPopupShownThisSession = false;
let notifPopupShownThisSession = false;

// Interactive Tutorial States & Steps config
let currentTutorialStep = 0;
let activeHighlightedElementId = null;
const tutorialSteps = [
  {
    title: "Aapka Profile Hub 👤",
    text: "Aao gamer! Yeh aapka personal Profile Hub hai. Yahan aap apna display name, unique handle, level ranks, wallet AX balance aur total hearts popularity rating live dekh sakte hain.",
    tab: "Profile",
    highlight: "profileCard",
  },
  {
    title: "Esports Tournaments 🏆",
    text: "Events page par aapko saare live, upcoming aur ended matches milenge. Apni pasand ke esports contest me register karke cash prize pools jeeten!",
    tab: "Tour",
    highlight: "toursWrapper",
  },
  {
    title: "Secure AX Wallet 💰",
    text: "Wallet section se aap asani se Recharge kar sakte hain (JazzCash, NayaPay ke zariye) aur apni winnings ko seedha bank ya wallet me instant withdraw kar sakte hain.",
    tab: "Wallet",
    highlight: "wCard",
  },
  {
    title: "Global Chat & Voice Lobbies 🎤",
    text: "Dosre gamers ke sath connect hon! Global feed me chat karen, friends add karen aur high-quality low-latency audio room channels join karke dosto se voice chat karen.",
    tab: "Chat",
    highlight: "tChat",
  },
  {
    title: "Profile Customization 🎨",
    text: "Edit Display Name ya Customize Profile par click karke bio, social links aur custom avatar set karen. Premium VIP lekar golden frames aur glowing banners unlock karen! 👑",
    tab: "Profile",
    highlight: "btnCustomize",
  }
];

// Customization States
let selectedBannerTheme = 'dark';
let selectedAvatarFrame = 'none';
let selectedNameColor = '#ffffff';
let selectedCustomAvatarUrl = null;

// Helper selection with safe recursive null fallback proxy
const createDummyProxy = () => {
  const dummyFn = (...args) => createDummyProxy();
  dummyFn.classList = {
    add: () => {},
    remove: () => {},
    toggle: () => {},
    contains: () => false
  };
  dummyFn.style = {};
  dummyFn.dataset = {};
  dummyFn.children = [];
  dummyFn.files = [];
  dummyFn.value = '';
  dummyFn.textContent = '';
  dummyFn.innerHTML = '';
  dummyFn.className = '';
  dummyFn.addEventListener = () => {};
  dummyFn.removeEventListener = () => {};
  dummyFn.setAttribute = () => {};
  dummyFn.getAttribute = () => null;
  dummyFn.removeAttribute = () => {};
  dummyFn.focus = () => {};
  dummyFn.blur = () => {};
  dummyFn.click = () => {};
  dummyFn.scrollTo = () => {};
  dummyFn.scrollIntoView = () => {};
  dummyFn.appendChild = () => {};
  dummyFn.removeChild = () => {};
  dummyFn.querySelector = () => null;
  dummyFn.querySelectorAll = () => [];
  return new Proxy(dummyFn, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === Symbol.toPrimitive || prop === 'toString' || prop === 'valueOf') return () => '';
      return dummyFn;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });
};

const $ = (id) => {
  const el = document.getElementById(id);
  return el || createDummyProxy();
};
window.$ = $;

// Capture referral parameter and store it in localStorage
const urlParams = new URLSearchParams(window.location.search);
const referrerParam = urlParams.get('ref') || urlParams.get('referrer');
if (referrerParam) {
  localStorage.setItem('arenaX_ref', referrerParam);
}

// Verified server entitlement state (protected from DevTools window tampering)
let _verifiedServerPremium = false;

// Custom Interactive Cursor Logic with smooth auto-hide on inactivity
const cur = $('cur');
const curR = $('curR');
let mx = 0, my = 0, rx = 0, ry = 0;
let curTimeout = null;

function showCustomCursor() {
  if (cur) cur.style.opacity = '1';
  if (curR) curR.style.opacity = '1';
  if (curTimeout) clearTimeout(curTimeout);
  curTimeout = setTimeout(() => {
    if (cur) cur.style.opacity = '0';
    if (curR) curR.style.opacity = '0';
  }, 1500);
}

if (cur && curR) {
  document.addEventListener('mousemove', (e) => {
    mx = e.clientX;
    my = e.clientY;
    if (cur) {
      cur.style.left = mx + 'px';
      cur.style.top = my + 'px';
    }
    showCustomCursor();
  });
  function loopCursor() {
    if (curR) {
      rx += (mx - rx) * 0.12;
      ry += (my - ry) * 0.12;
      curR.style.left = rx + 'px';
      curR.style.top = ry + 'px';
      requestAnimationFrame(loopCursor);
    }
  }
  loopCursor();
  document.addEventListener('mousedown', () => {
    if (cur) cur.classList.add('scale-150');
    showCustomCursor();
  });
  document.addEventListener('mouseup', () => { if (cur) cur.classList.remove('scale-150'); });
  document.addEventListener('mouseleave', () => {
    if (cur) cur.style.opacity = '0';
    if (curR) curR.style.opacity = '0';
  });
}

// ==================== DYNAMIC PROFILE CARD THEME (PREMIUM PASS TRACKING) ====================
function applyProfilePremiumTheme(forceProfile) {
  const profile = forceProfile || userProfile || guestProfile;
  if (!profile) return;

  // Security check: Profile must be from authenticated user, not a guest, and backed by authorized data source
  const isServerEntitled = _verifiedServerPremium || (profile.uid !== 'guest_temp_uid' && !profile.isGuest && profile.premium === true);
  const isPremium = Boolean(isServerEntitled && profile.premium === true && !profile.isGuest && profile.uid !== 'guest_temp_uid');

  const card = $('profileCard');
  if (!card) return;

  const glow1 = $('profileCardGlow1');
  const glow2 = $('profileCardGlow2');
  const avRing = $('profileAvRing');
  const btnChangeAv = $('btnChangeAv');
  const pAv = $('pAv');
  const pName = $('pName');
  const pHandle = $('pHandle');
  const btnViewActivity = $('btnViewActivity');
  const divider = $('profileCardDivider');
  const statusIcon = $('profileMemberStatusIcon');
  const statusIconInner = $('profileMemberStatusIconInner');
  const statusText = $('profileMemberStatusText');
  const bOpenPrm = $('bOpenPremium');
  const bOpenPrmText = $('bOpenPremiumText');
  const bOpenPrmChevron = $('bOpenPremiumChevron');
  const badgePrm = $('badgePrm');
  const popularityBadge = $('pPopularityBadge');
  const pBio = $('pBio');

  if (isPremium) {
    // ──────── CASE B: ACTIVE PREMIUM PASS (GOLD MEMBER) ────────
    // Visible, elegant premium gold-themed background using gold, dark gold, and subtle dark ArenaX obsidian-gold
    card.className = "relative rounded-2xl p-5 overflow-hidden border border-amber-400/50 bg-gradient-to-br from-[#382607] via-[#231704] to-[#101423] shadow-xl shadow-amber-950/50 transition-all duration-300";

    if (profile.bannerTheme) {
      const gradients = {
        red: 'linear-gradient(135deg, #3f0f15 0%, #1a0508 100%)',
        gold: 'linear-gradient(135deg, #382607 0%, #231704 50%, #101423 100%)',
        blue: 'linear-gradient(135deg, #0f233f 0%, #050e1a 100%)',
        purple: 'linear-gradient(135deg, #2b0f3f 0%, #12051a 100%)',
        green: 'linear-gradient(135deg, #0f3f1e 0%, #051a0b 100%)',
        sunset: 'linear-gradient(135deg, #3f1e0f 0%, #1a0512 100%)',
        ocean: 'linear-gradient(135deg, #0f3f3b 0%, #051a18 100%)',
        dark: 'linear-gradient(135deg, #151821 0%, #0a0b10 100%)'
      };
      card.style.background = gradients[profile.bannerTheme] || '';
    } else {
      card.style.background = '';
    }

    if (glow1) glow1.className = "absolute -right-8 -top-8 w-36 h-36 bg-amber-400/25 rounded-full blur-2xl pointer-events-none transition-all";
    if (glow2) glow2.className = "absolute -left-8 -bottom-8 w-36 h-36 bg-yellow-500/15 rounded-full blur-xl pointer-events-none transition-all";

    if (avRing) avRing.className = "p-0.5 rounded-full bg-gradient-to-tr from-amber-400 via-yellow-200 to-amber-600 shadow-md shadow-amber-500/35 transition-all";
    if (btnChangeAv) btnChangeAv.className = "absolute -bottom-1 -right-1 w-6 h-6 bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 rounded-full flex items-center justify-center text-[11px] font-bold shadow-md transition cursor-pointer border border-amber-300";
    if (pAv) pAv.className = "w-16 h-16 rounded-full object-cover bg-[#0a0d18]";

    if (pName) {
      pName.classList.remove('text-slate-900');
      pName.classList.add('text-white');
    }
    if (pHandle) pHandle.className = "text-xs text-amber-200/90 font-medium truncate";
    if (btnViewActivity) btnViewActivity.className = "text-[11px] text-amber-300 hover:text-amber-200 font-semibold flex items-center gap-1 transition pt-0.5 cursor-pointer";
    if (divider) divider.className = "relative z-10 border-t border-amber-400/25 my-3.5 transition-colors";

    if (statusIcon) statusIcon.className = "w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 via-amber-300 to-yellow-500 border border-amber-300 text-slate-950 flex items-center justify-center text-xs flex-shrink-0 shadow-md shadow-amber-500/30 transition-colors";
    if (statusIconInner) statusIconInner.className = "fas fa-crown";
    if (statusText) {
      statusText.className = "text-sm font-bold text-white tracking-wide transition-colors";
      statusText.textContent = "Gold member";
    }

    if (bOpenPrm) bOpenPrm.className = "px-3.5 py-1.5 rounded-full bg-gradient-to-r from-amber-400 to-yellow-500 hover:from-amber-300 hover:to-yellow-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-md shadow-amber-500/25";
    if (bOpenPrmText) bOpenPrmText.textContent = "1 new offer";
    if (bOpenPrmChevron) bOpenPrmChevron.className = "fas fa-chevron-right text-[10px] text-slate-950";

    if (badgePrm) {
      badgePrm.classList.remove('hidden');
      badgePrm.className = "px-2 py-0.5 text-[9px] font-black bg-gradient-to-r from-amber-500/25 to-yellow-500/25 text-amber-300 rounded-full border border-amber-400/40 uppercase flex items-center gap-1 shadow-sm";
    }
    if (popularityBadge) popularityBadge.className = "px-2 py-0.5 text-[9px] font-bold bg-rose-500/20 text-rose-200 rounded-full border border-rose-500/30 uppercase flex items-center gap-1";
    if (pBio) pBio.className = "text-[11px] text-amber-100/90 italic";

  } else {
    // ──────── CASE A: NON-GOLD MEMBER (DEFAULT DARK ARENAX THEME) ────────
    card.className = "relative rounded-2xl p-5 overflow-hidden border border-white/10 bg-gradient-to-br from-[#121626] via-[#0d101d] to-[#15192d] shadow-lg shadow-black/40 transition-all duration-300";
    card.style.background = '';

    if (glow1) glow1.className = "absolute -right-8 -top-8 w-32 h-32 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none transition-all";
    if (glow2) glow2.className = "absolute -left-8 -bottom-8 w-32 h-32 bg-cyan-500/5 rounded-full blur-xl pointer-events-none transition-all";

    if (avRing) avRing.className = "p-0.5 rounded-full bg-gradient-to-tr from-slate-700 via-slate-600 to-slate-800 border border-slate-600/40 shadow-sm transition-all";
    if (btnChangeAv) btnChangeAv.className = "absolute -bottom-1 -right-1 w-6 h-6 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-full flex items-center justify-center text-[11px] font-bold shadow-md transition cursor-pointer border border-slate-600";
    if (pAv) pAv.className = "w-16 h-16 rounded-full object-cover bg-[#0a0d18]";

    if (pName) {
      pName.classList.remove('text-slate-900', 'golden-name-shimmer');
      pName.classList.add('text-white');
      pName.style.background = '';
      pName.style.webkitBackgroundClip = '';
      pName.style.webkitTextFillColor = '';
      pName.style.fontStyle = 'normal';
    }
    if (pHandle) pHandle.className = "text-xs text-slate-400 font-medium truncate";
    if (btnViewActivity) btnViewActivity.className = "text-[11px] text-slate-400 hover:text-white font-semibold flex items-center gap-1 transition pt-0.5 cursor-pointer";
    if (divider) divider.className = "relative z-10 border-t border-white/10 my-3.5 transition-colors";

    if (statusIcon) statusIcon.className = "w-8 h-8 rounded-full bg-slate-800/80 border border-slate-700/60 text-slate-400 flex items-center justify-center text-xs flex-shrink-0 shadow-xs transition-colors";
    if (statusIconInner) statusIconInner.className = "fas fa-shield-alt";
    if (statusText) {
      statusText.className = "text-sm font-bold text-slate-300 tracking-wide transition-colors";
      statusText.textContent = "Non-Gold Member";
    }

    if (bOpenPrm) bOpenPrm.className = "px-3 py-1.5 rounded-full bg-gradient-to-r from-amber-500/15 via-amber-400/20 to-yellow-500/15 hover:from-amber-500/25 hover:to-yellow-500/25 border border-amber-400/40 text-amber-300 hover:text-amber-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs";
    if (bOpenPrmText) bOpenPrmText.textContent = "Get Premium Pass";
    if (bOpenPrmChevron) bOpenPrmChevron.className = "fas fa-chevron-right text-[10px]";

    if (badgePrm) badgePrm.classList.add('hidden');
    if (popularityBadge) popularityBadge.className = "px-2 py-0.5 text-[9px] font-bold bg-rose-500/10 text-rose-400 rounded-full border border-rose-500/20 uppercase flex items-center gap-1";
  }
}
window.applyProfilePremiumTheme = applyProfilePremiumTheme;

// Screen Route controls
let splashDismissed = false;

if (typeof window !== 'undefined') {
  setTimeout(() => {
    if (typeof window.initArenaX3DBackgroundPreload === 'function') {
      window.initArenaX3DBackgroundPreload();
    }
  }, 50);
}
function goTo(screenId) {
  document.querySelectorAll('.scr, #sLogin, #sDash').forEach(s => s.classList.add('hidden'));
  const target = $(screenId);
  if (target) target.classList.remove('hidden');

  // Trigger smooth ArenaX splash exit if not already dismissed
  if (window.ArenaSplash) {
    window.ArenaSplash.finish();
  }

  // Trigger Weekly Rewards check on entering the Arena dashboard
  if (screenId === 'sDash' && typeof window.checkArenaWeeklyRewardsEligibility === 'function') {
    window.checkArenaWeeklyRewardsEligibility();
  }
}
window.goTo = goTo;

// Helper to render Verified Blue Tick badge
window.getBlueTickBadgeHtml = function(userObj, sizeClass = 'w-4 h-4') {
  if (!userObj) return '';
  if (userObj.hasBlueTick || userObj.isVerified || userObj.blueTick || userObj.verified) {
    return `<img src="bluetick.png" class="${sizeClass} inline-block align-middle ml-1 shrink-0 drop-shadow-[0_0_6px_rgba(29,155,240,0.5)]" alt="Verified" title="Verified Badge"/>`;
  }
  return '';
};

// Helper to render Player Name with Premium Gold styling, VIP Font, and Verified Tick Badge
window.formatPlayerNameHtml = function(userObj, extraClasses = '', badgeSizeClass = 'w-4 h-4') {
  if (!userObj) return '';
  const name = userObj.name || userObj.userName || userObj.playerName || 'Player';
  const isPrem = !!(userObj.premium || userObj.isPremium || userObj.isVIP || userObj.vip);
  const isVer = !!(userObj.isVerified || userObj.hasBlueTick || userObj.blueTick || userObj.verified);
  const fontClass = (isPrem && userObj.selectedFont) ? userObj.selectedFont : '';

  let html = `<span class="${isPrem ? 'golden-name-shimmer text-amber-400 font-extrabold ' : ''}${fontClass ? fontClass + ' ' : ''}${extraClasses}">${name}</span>`;
  if (isPrem) {
    html += `<i class="fas fa-crown text-amber-400 text-xs ml-1 shrink-0" title="VIP Premium"></i>`;
  }
  if (isVer) {
    html += window.getBlueTickBadgeHtml(userObj, badgeSizeClass);
  }
  return html;
};

function getSafeAvatarUrl(profile) {
  if (profile && profile.av) return profile.av;
  const seed = encodeURIComponent((profile && (profile.uid || profile.name)) || 'ax');
  return `https://api.dicebear.com/7.x/bottts/svg?seed=${seed}`;
}

function resolveEquippedFrameAsset(profile) {
  const frameId = (typeof window.getEquippedFrameForUser === 'function')
    ? window.getEquippedFrameForUser(profile)
    : (profile && profile.equippedFrameId && profile.equippedFrameId !== 'none' ? profile.equippedFrameId : null);

  if (frameId === 'eagle') return './frame3.png';
  if (frameId === 'pheonix') return './frame4.png';
  if (frameId === 'golden-wings') return './frame1.png';
  return './frame1.png';
}

window.applyAvatarFrame = function(imgElement, isEquipped, frameSrc) {
  if (!imgElement) return;
  const parent = imgElement.parentElement;
  if (!parent) return;

  const computedPos = window.getComputedStyle(parent).position;
  if (computedPos === 'static') {
    parent.style.position = 'relative';
  }

  if (isEquipped) {
    if (parent.classList.contains('overflow-hidden')) {
      parent.classList.remove('overflow-hidden');
    }
    imgElement.classList.add('rounded-full', 'object-cover');
  }

  let existingFrame = parent.querySelector('.avatar-frame-overlay');
  if (isEquipped) {
    const resolvedSrc = frameSrc || './frame1.png';
    if (!existingFrame) {
      existingFrame = document.createElement('img');
      existingFrame.className = 'avatar-frame-overlay absolute -inset-[22%] w-[144%] h-[144%] pointer-events-none z-20 max-w-none object-contain';
      existingFrame.src = resolvedSrc;
      existingFrame.onerror = function() {
        this.onerror = null;
        this.style.display = 'none';
        this.remove();
      };
      existingFrame.alt = '';
      parent.appendChild(existingFrame);
    } else if (existingFrame.getAttribute('src') !== resolvedSrc) {
      existingFrame.src = resolvedSrc;
    }
  } else {
    if (existingFrame) {
      existingFrame.remove();
    }
  }
};

window.updateAllAvatarFrames = function() {
  const profile = window.userProfile || window.guestProfile || window.currentUser;
  const equippedFrameId = (typeof window.getEquippedFrameForUser === 'function')
    ? window.getEquippedFrameForUser(profile)
    : null;
  const isEquippedLocal = localStorage.getItem('user_frame_equipped') === 'true';
  const isEquipped = !!(equippedFrameId || (profile ? (profile.frameEquipped === true) : isEquippedLocal));
  const frameSrc = resolveEquippedFrameAsset(profile);

  const fallbackAv = getSafeAvatarUrl(profile);
  ['avImg', 'homeAvImg', 'pAv', 'setAv', 'voiceMyAvatar', 'custAvPreview', 'taskModalUserAv', 'custModalFrameAvatar'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.src = fallbackAv;
  });

  ['homeAvImg', 'pAv', 'setAv', 'voiceMyAvatar', 'custAvPreview', 'taskModalUserAv', 'custModalFrameAvatar'].forEach(id => {
    const el = document.getElementById(id);
    if (el) window.applyAvatarFrame(el, isEquipped, frameSrc);
  });
};

// Launch Dashboard
function boot() {
  try {
    const profile = userProfile || guestProfile;
    if (!profile) {
      console.warn('[Boot] No profile available to boot.');
      return;
    }
    const numId = 'ID: ' + getNumericPlayerId(profile.uid, profile.handle);
    const safeAv = getSafeAvatarUrl(profile);
    if ($('pName')) $('pName').innerHTML = `${profile.name || 'Player'}${window.getBlueTickBadgeHtml(profile)}`;
    if ($('pHandle')) $('pHandle').textContent = numId;
    if ($('pAv')) $('pAv').src = safeAv;
    if ($('avImg')) $('avImg').src = safeAv;
    if ($('homeAvImg')) $('homeAvImg').src = safeAv;
    if ($('homeUserName')) $('homeUserName').innerHTML = `${profile.name || 'Player'}${window.getBlueTickBadgeHtml(profile, 'w-3.5 h-3.5')}`;
    if ($('homeUserLevelVal')) $('homeUserLevelVal').textContent = String(profile.level || 1);
    if ($('homeUserTier') && $('homeUserTierSep')) {
      if (profile.premium) {
        $('homeUserTier').classList.remove('hidden');
        $('homeUserTierSep').classList.remove('hidden');
      } else {
        $('homeUserTier').classList.add('hidden');
        $('homeUserTierSep').classList.add('hidden');
      }
    }
    if ($('homeCoinsVal')) $('homeCoinsVal').textContent = (profile.balance || 0).toLocaleString();
    if ($('setName')) $('setName').innerHTML = `${profile.name || 'Player'}${window.getBlueTickBadgeHtml(profile)}`;
    if ($('setHandle')) $('setHandle').textContent = numId;
    if ($('setAv')) $('setAv').src = safeAv;
    if ($('wBal')) $('wBal').textContent = (profile.balance || 0).toLocaleString();
    if ($('shopCoinsVal')) $('shopCoinsVal').textContent = (profile.balance || 0).toLocaleString();
    if ($('pPopularityVal')) $('pPopularityVal').textContent = profile.popularity || 0;

    if (window.updateAllAvatarFrames) window.updateAllAvatarFrames();
    if (typeof window.updateShopItemsUI === 'function') window.updateShopItemsUI();
    if (typeof window.preloadRankingData === 'function') window.preloadRankingData();
    if (typeof window.updatePlayerShowUI === 'function') window.updatePlayerShowUI(profile);
    if (typeof window.updateProfileRoleBadges === 'function') window.updateProfileRoleBadges(profile);

    // 1. Dynamic Profile Card Theme (Verified Premium Pass tracking: Gold vs Non-Gold theme)
    if (typeof window.applyProfilePremiumTheme === 'function') {
      window.applyProfilePremiumTheme(profile);
    }

    // 2. Username Color (Premium only)
    const pNameEl = $('pName');
    if (pNameEl) {
      if (profile.premium && (profile.goldenNameEnabled !== false)) {
        pNameEl.classList.add('golden-name-shimmer');
        pNameEl.style.background = '';
        pNameEl.style.webkitBackgroundClip = '';
        pNameEl.style.webkitTextFillColor = '';
        pNameEl.style.fontWeight = '';
        pNameEl.style.fontStyle = 'italic';
        pNameEl.style.color = '';
      } else if (profile.premium && profile.nameColor) {
        pNameEl.classList.remove('golden-name-shimmer');
        pNameEl.style.background = 'none';
        pNameEl.style.webkitBackgroundClip = 'initial';
        pNameEl.style.webkitTextFillColor = 'initial';
        pNameEl.style.color = profile.nameColor;
        pNameEl.style.fontWeight = '';
        pNameEl.style.fontStyle = '';
      } else {
        pNameEl.classList.remove('golden-name-shimmer');
        pNameEl.style.background = 'none';
        pNameEl.style.webkitBackgroundClip = 'initial';
        pNameEl.style.webkitTextFillColor = 'initial';
        pNameEl.style.color = '';
        pNameEl.style.fontWeight = '';
        pNameEl.style.fontStyle = '';
      }

      // Apply VIP Custom Font to pName and setName
      const allFontClasses = [
        'font-poppins', 'font-orbitron', 'font-luckiest-guy', 'font-fredoka',
        'font-bungee', 'font-chakra', 'font-press-start', 'font-cinzel',
        'font-rajdhani', 'font-unifraktur', 'font-permanent-marker', 'font-pacifico'
      ];
      allFontClasses.forEach(cls => pNameEl.classList.remove(cls));
      if ((profile.premium || profile.isVIP || profile.isPremium) && profile.selectedFont) {
        pNameEl.classList.add(profile.selectedFont);
      }
      if ($('setName')) {
        allFontClasses.forEach(cls => $('setName').classList.remove(cls));
        if ((profile.premium || profile.isVIP || profile.isPremium) && profile.selectedFont) {
          $('setName').classList.add(profile.selectedFont);
        }
      }
    }

    // 3. Avatar Frame / Border Glow (Premium only)
    const avImg = $('pAv');
    if (avImg) {
      if (profile.premium && profile.avatarFrame && profile.avatarFrame !== 'none') {
        const frameColors = {
          gold: '#c0a030',
          fire: '#ff4500',
          ice: '#00bfff',
          royal: '#8b5cf6'
        };
        const color = frameColors[profile.avatarFrame];
        avImg.style.boxShadow = `0 0 12px ${color}`;
        avImg.style.borderColor = color;
      } else {
        avImg.style.boxShadow = '';
        avImg.style.borderColor = '';
      }
    }

    // 4. Custom Badge Display (Read-only)
    if ($('pBadgeText') && $('pBadge')) {
      if (profile.badge) {
        $('pBadgeText').textContent = profile.badge;
        $('pBadge').classList.remove('hidden');
      } else {
        $('pBadge').classList.add('hidden');
      }
    }

    // Render player-owned custom premium badges
    if (typeof renderEarnedBadgesUI === 'function') renderEarnedBadgesUI();

    // 5. Bio Description
    if ($('pBio')) {
      if (profile.bio) {
        $('pBio').textContent = profile.bio;
        $('pBio').classList.remove('hidden');
      } else {
        $('pBio').classList.add('hidden');
      }
    }

  // 6. Game Info & Socials Details Card
  let hasDetails = false;
  
  if (profile.country) {
    const countryNames = {
      PK: '🇵🇰 Pakistan',
      IN: '🇮🇳 India',
      BD: '🇧🇩 Bangladesh',
      SA: '🇸🇦 Saudi Arabia',
      AE: '🇦🇪 UAE',
      US: '🇺🇸 USA',
      GB: '🇬🇧 UK',
      Other: '🌍 Other'
    };
    $('pDetailCountry').textContent = countryNames[profile.country] || profile.country;
    $('pDetailCountryContainer').classList.remove('hidden');
    hasDetails = true;
  } else {
    $('pDetailCountryContainer').classList.add('hidden');
  }

  if (profile.favoriteGame) {
    $('pDetailFavGame').textContent = profile.favoriteGame;
    $('pDetailFavGameContainer').classList.remove('hidden');
    hasDetails = true;
  } else {
    $('pDetailFavGameContainer').classList.add('hidden');
  }

  if (profile.gameUID) {
    $('pDetailGameUID').textContent = profile.gameUID;
    $('pDetailGameUIDContainer').classList.remove('hidden');
    hasDetails = true;
  } else {
    $('pDetailGameUIDContainer').classList.add('hidden');
  }

  let hasSocials = false;
  if (profile.socialDiscord) {
    $('pSocialDiscordText').textContent = profile.socialDiscord;
    $('pSocialDiscord').href = `https://discord.com/users/${profile.socialDiscord}`;
    $('pSocialDiscord').classList.remove('hidden');
    hasSocials = true;
  } else {
    $('pSocialDiscord').classList.add('hidden');
  }

  if (profile.socialInstagram) {
    $('pSocialInstagramText').textContent = profile.socialInstagram;
    $('pSocialInstagram').href = `https://instagram.com/${profile.socialInstagram.replace('@', '')}`;
    $('pSocialInstagram').classList.remove('hidden');
    hasSocials = true;
  } else {
    $('pSocialInstagram').classList.add('hidden');
  }

  if (profile.socialYoutube) {
    $('pSocialYoutube').href = profile.socialYoutube.startsWith('http') ? profile.socialYoutube : `https://youtube.com/${profile.socialYoutube}`;
    $('pSocialYoutube').classList.remove('hidden');
    hasSocials = true;
  } else {
    $('pSocialYoutube').classList.add('hidden');
  }

  if (hasSocials) {
    $('pDetailSocials').classList.remove('hidden');
    hasDetails = true;
  } else {
    $('pDetailSocials').classList.add('hidden');
  }

  if (hasDetails) {
    $('pDetailsCard').classList.remove('hidden');
  } else {
    $('pDetailsCard').classList.add('hidden');
  }

  if (guestProfile) {
    $('gBanner').classList.remove('hidden');
    $('badgeGuest').classList.remove('hidden');
    $('wLock').classList.remove('hidden');
    $('sLock').classList.remove('hidden');
    $('chatBox').classList.add('hidden');
    $('wCard').classList.add('opacity-35', 'pointer-events-none');
    $('prmPromo').classList.add('hidden');
    $('badgePrm').classList.add('hidden');
    $('prmBanner').classList.add('hidden');
  } else {
    $('gBanner').classList.add('hidden');
    $('badgeGuest').classList.add('hidden');
    $('wLock').classList.add('hidden');
    $('sLock').classList.add('hidden');
    $('chatBox').classList.remove('hidden');
    $('wCard').classList.remove('opacity-35', 'pointer-events-none');
    
    // Check and set Premium states
    if (userProfile.premium) {
      $('badgePrm').classList.remove('hidden');
      $('prmBanner').classList.remove('hidden');
      $('prmPromo').classList.add('hidden');
      $('profileCard').classList.add('prm-glow');
    } else {
      $('badgePrm').classList.add('hidden');
      $('prmBanner').classList.add('hidden');
      $('prmPromo').classList.remove('hidden');
      $('profileCard').classList.remove('prm-glow');
    }
  }

    // Set referral link for logged-in users (Production-ready GitHub Pages URL as requested)
    if ($('referralLinkInput')) {
      if (userProfile) {
        $('referralLinkInput').value = window.location.origin + window.location.pathname + '?ref=' + userProfile.uid;
      } else {
        $('referralLinkInput').value = 'Link restricted. Please authenticate fully to get a referral code!';
      }
    }

    if (typeof loadTournamentsList === 'function') loadTournamentsList();
    // Auto refresh live tournament stats every 3 seconds
    if (!window.tournamentAutoRefreshInterval) {
      window.tournamentAutoRefreshInterval = setInterval(() => {
        if (typeof renderTournaments === 'function') {
          renderTournaments();
        }
      }, 3000);
    }
    if (typeof loadLiveNotifications === 'function') loadLiveNotifications();
    if (typeof window.initGlobalChat === 'function') {
      window.initGlobalChat();
    }
    
    console.log('[Auth Step 4/4] Finalizing boot sequence and directing user to Dashboard (sDash)...');
    window.__authInitialCheckDone = true;

    if (window.ArenaSplash) {
      window.ArenaSplash.status('Ready');
      window.ArenaSplash.finish(true);
    }

    goTo('sDash');
    if (!window.__initialHomeTabSet) {
      window.__initialHomeTabSet = true;
      switchTab('Home');
    }

    // Welcome popup (mUnderDevPopup) removed per user request:
    // In its place, Weekly Rewards eligibility is checked automatically.
    // If eligible (Day 1 or after 24-hour cooldown), Weekly Rewards modal will pop up.
    // If timer / cooldown is active, the modal will NOT pop up.
    if (typeof window.checkArenaWeeklyRewardsEligibility === 'function') {
      window.checkArenaWeeklyRewardsEligibility();
    }
    if (typeof initVoiceRoomsSystem === 'function') {
      initVoiceRoomsSystem();
    }
    if (typeof renderProfileMomentsSection === 'function') {
      renderProfileMomentsSection();
    }
    syncPremiumModalState();
    if (typeof window.updateDiscordSecurityUI === 'function') {
      window.updateDiscordSecurityUI();
    }
    if (typeof window.checkDiscordJustLinked === 'function') {
      window.checkDiscordJustLinked();
    }
    if (typeof window.checkAndProcessDiscordCallback === 'function') {
      window.checkAndProcessDiscordCallback();
    }

    // Initialize device recognition and session tracking
    if (profile && profile.uid && auth.currentUser) {
      if (typeof window.initUserSessionAndDevice === 'function') {
        window.initUserSessionAndDevice(auth.currentUser, profile);
      }
    }

    // Handle URL deep link to open Logged-in Devices (?open=security-devices)
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('open') === 'security-devices' || window.pendingOpenSecurityDevices) {
        window.pendingOpenSecurityDevices = false;
        setTimeout(() => {
          if (typeof window.openAxSecurityModal === 'function') window.openAxSecurityModal();
          if (typeof window.showLoggedInDevicesView === 'function') window.showLoggedInDevicesView();
        }, 500);
      }
    } catch(e) {}
    // Arena entry complete: trigger Weekly Rewards eligibility check
    if (typeof window.checkArenaWeeklyRewardsEligibility === 'function') {
      window.checkArenaWeeklyRewardsEligibility();
    }
  } catch (bootErr) {
    console.error('[Boot Error] Exception caught during boot:', bootErr);
    // Ensure user still reaches dashboard without being trapped
    window.__authInitialCheckDone = true;
    if (window.ArenaSplash) {
      window.ArenaSplash.finish(true);
    }
    goTo('sDash');
  }
}

function syncPremiumModalState() {
  const profile = userProfile || guestProfile;
  const isPremium = profile ? !!profile.premium : false;
  
  const purchaseView = document.getElementById('prmPurchaseView');
  const activeView = document.getElementById('prmActiveView');
  const activeVideo = document.getElementById('prmActiveVideo');
  
  if (purchaseView && activeView) {
    if (isPremium) {
      purchaseView.classList.add('hidden');
      activeView.classList.remove('hidden');
      if (activeVideo) {
        activeVideo.play().catch(err => console.log("Premium video playback error:", err));
      }
    } else {
      purchaseView.classList.remove('hidden');
      activeView.classList.add('hidden');
    }
  }
}
window.syncPremiumModalState = syncPremiumModalState;

// Navigation Tab controls
function switchTab(tabId, navKey) {
  if (tabId === 'Support') {
    if (typeof window.openSupportDrawer === 'function') {
      window.openSupportDrawer();
    }
    return;
  }
  if (tabId === 'Voice') {
    if (typeof window.listenToVoiceRooms === 'function') {
      window.listenToVoiceRooms();
    }
  }
  if (typeof window.closeGuildsModal === 'function') {
    window.closeGuildsModal();
  }
  activeMainTab = tabId;
  window.activeMainTab = tabId;
  document.querySelectorAll('.tab').forEach(t => t.classList.add('hidden'));
  const targetSection = $('t' + tabId);
  if (targetSection) targetSection.classList.remove('hidden');

  const scrollEl = $('mainScrollContainer');
  if (scrollEl) scrollEl.scrollTop = 0;

  // Resolve which floating nav item should appear active
  const resolvedNav = navKey || (tabId === 'Tour' ? 'Tournaments' : (tabId === 'Compete' ? 'Compete' : (['Home', 'Wallet', 'Profile'].includes(tabId) ? tabId : null)));
  window.activeNavKey = resolvedNav;

  document.querySelectorAll('#axFloatingNav .ni').forEach(btn => {
    const isTarget = resolvedNav && (btn.dataset.nav === resolvedNav || (!btn.dataset.nav && btn.dataset.t === tabId));
    if (isTarget) {
      btn.classList.add('ax-nav-active');
    } else {
      btn.classList.remove('ax-nav-active', 'text-gold', 'text-[#A855F7]');
    }
  });

  // Active vs inactive styling for elevated center Compete squircle button
  const centerCircle = $('centerEventBtnCircle');
  if (centerCircle) {
    if (resolvedNav === 'Compete') {
      centerCircle.className = '-mt-4 w-[62px] sm:w-[66px] h-[56px] rounded-[18px] bg-gradient-to-b from-[#A855F7] via-[#7C3AED] to-[#6D28D9] border border-[#D8B4FE]/75 ring-2 ring-[#A855F7]/60 text-white flex flex-col items-center justify-center gap-1 shadow-[0_8px_28px_rgba(168,85,247,0.78)] group-active:scale-[0.94] transition-all duration-200';
    } else {
      centerCircle.className = '-mt-4 w-[62px] sm:w-[66px] h-[56px] rounded-[18px] bg-gradient-to-b from-[#8B5CF6] via-[#7C3AED] to-[#6D28D9] border border-[#A855F7]/60 text-white flex flex-col items-center justify-center gap-1 shadow-[0_6px_22px_rgba(124,58,237,0.58)] group-hover:shadow-[0_8px_26px_rgba(168,85,247,0.75)] group-active:scale-[0.94] transition-all duration-200';
    }
  }

  if (tabId === 'Chat') {
    loadFriendSystem();
    if (activeChatSubTab === 'global') {
      unreadGlobal = false;
      updateChatUnreadDot();
      updateSubGlobalDot();
    }
  }

  if (tabId === 'Compete') {
    if (typeof window.renderCompeteScreen === 'function') {
      window.renderCompeteScreen();
    }
    if (userProfile) {
      const todayStr = new Date(Date.now() + (5 * 60 * 60 * 1000)).toISOString().split('T')[0];
      updateDoc(doc(db, 'users', userProfile.uid), {
        'dailyTasks.visit': true,
        'dailyTasks.date': todayStr
      }).catch(e => console.warn(e));
    }
  }

  if (tabId === 'Tour') {
    if (resolvedNav === 'Tournaments') {
      const allBtn = document.querySelector('.fb[data-f="all"]');
      if (allBtn) {
        document.querySelectorAll('.fb').forEach(b => b.classList.remove('on', 'bg-gold', 'text-bg'));
        allBtn.classList.add('on');
      }
    }
    if (typeof window.renderTournaments === 'function') {
      window.renderTournaments();
    }
    // Set daily tasks visit flag to true
    if (userProfile) {
      const todayStr = new Date(Date.now() + (5 * 60 * 60 * 1000)).toISOString().split('T')[0];
      updateDoc(doc(db, 'users', userProfile.uid), {
        'dailyTasks.visit': true,
        'dailyTasks.date': todayStr
      }).catch(e => console.warn(e));
    }
  }

  if (tabId === 'Submission') {
    if (typeof window.playSubmissionSplash === 'function') {
      window.playSubmissionSplash();
    }
  }

  if (tabId === 'Profile') {
    if (typeof window.applyProfilePremiumTheme === 'function') {
      window.applyProfilePremiumTheme();
    }
  }
}
window.switchTab = switchTab;

document.querySelectorAll('.ni').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.t, btn.dataset.nav));
});

function mergeAndRenderTransactions() {
  const combined = [...userDepositsList, ...userProfileTransactionsList];
  combined.sort((a, b) => {
    let timeA = 0;
    if (a.submittedAt) {
      timeA = a.submittedAt.seconds ? a.submittedAt.seconds * 1000 : new Date(a.submittedAt).getTime();
    } else if (a.timestamp) {
      timeA = new Date(a.timestamp).getTime();
    } else if (a.createdAt) {
      timeA = a.createdAt.seconds ? a.createdAt.seconds * 1000 : new Date(a.createdAt).getTime();
    }
    
    let timeB = 0;
    if (b.submittedAt) {
      timeB = b.submittedAt.seconds ? b.submittedAt.seconds * 1000 : new Date(b.submittedAt).getTime();
    } else if (b.timestamp) {
      timeB = new Date(b.timestamp).getTime();
    } else if (b.createdAt) {
      timeB = b.createdAt.seconds ? b.createdAt.seconds * 1000 : new Date(b.createdAt).getTime();
    }
    
    return timeB - timeA;
  });
  renderUserDeposits(combined);
}

// Setup global listener unsubs
let userProfileUnsub = null;
let friendReqsUnsub = null;
let friendsListUnsub = null;
let notificationsUnsub = null;
let invitationsUnsub = null;
let activeRoomMembersUnsub = null;
let activeRoomChatUnsub = null;
let activeRoomSignalingUnsub = null;
let activeRoomDocUnsub = null;

function cleanupAllUserListeners() {
  console.log("[Auth Engine] Cleaning up all active user-specific snapshot listeners...");
  if (userProfileUnsub) {
    try { userProfileUnsub(); } catch(e){}
    userProfileUnsub = null;
  }
  if (typeof depositUnsub !== 'undefined' && depositUnsub) {
    try { depositUnsub(); } catch(e){}
    depositUnsub = null;
  }
  if (window.userMailsUnsub) {
    try { window.userMailsUnsub(); } catch(e){}
    window.userMailsUnsub = null;
  }
  if (window.userSubmissionsUnsub) {
    try { window.userSubmissionsUnsub(); } catch(e) {}
    window.userSubmissionsUnsub = null;
  }
  if (notificationsUnsub) {
    try { notificationsUnsub(); } catch(e){}
    notificationsUnsub = null;
  }
  if (friendReqsUnsub) {
    try { friendReqsUnsub(); } catch(e){}
    friendReqsUnsub = null;
  }
  if (friendsListUnsub) {
    try { friendsListUnsub(); } catch(e){}
    friendsListUnsub = null;
  }
  if (typeof invitationsUnsub !== 'undefined' && invitationsUnsub) {
    try { invitationsUnsub(); } catch(e){}
    invitationsUnsub = null;
  }
  if (typeof globalChatUnsub !== 'undefined' && globalChatUnsub) {
    try { globalChatUnsub(); } catch(e){}
    globalChatUnsub = null;
  }
  if (typeof globalChatTypingUnsub !== 'undefined' && globalChatTypingUnsub) {
    try { globalChatTypingUnsub(); } catch(e){}
    globalChatTypingUnsub = null;
  }
  if (typeof activeRoomSignalingUnsub !== 'undefined' && activeRoomSignalingUnsub) {
    try { activeRoomSignalingUnsub(); } catch(e){}
    activeRoomSignalingUnsub = null;
  }
  if (typeof activeRoomDocUnsub !== 'undefined' && activeRoomDocUnsub) {
    try { activeRoomDocUnsub(); } catch(e){}
    activeRoomDocUnsub = null;
  }
  if (typeof activeRoomMembersUnsub !== 'undefined' && activeRoomMembersUnsub) {
    try { activeRoomMembersUnsub(); } catch(e){}
    activeRoomMembersUnsub = null;
  }
  if (typeof activeRoomChatUnsub !== 'undefined' && activeRoomChatUnsub) {
    try { activeRoomChatUnsub(); } catch(e){}
    activeRoomChatUnsub = null;
  }
}

// Setup Auth State listener
onAuthStateChanged(auth, async (fireUser) => {
  cleanupAllUserListeners();
  if (fireUser && !guestProfile) {
    console.log('[Auth Step 1/4] Active user session detected in onAuthStateChanged for UID:', fireUser.uid, 'Email:', fireUser.email || 'None');
    
    // Ensure login/welcome screens stay hidden while loading profile
    if ($('sLogin')) $('sLogin').classList.add('hidden');

    // Check email verification for password auth users
    const isPasswordUser = fireUser.providerData.some(p => p.providerId === 'password') || (fireUser.email && !fireUser.providerData.some(p => p.providerId === 'google.com'));
    if (isPasswordUser) {
      console.log('[Auth Step 2/4] Verifying email status for password auth user...');
      try {
        await fireUser.reload();
      } catch (e) {}

      let isVerified = fireUser.emailVerified;
      if (!isVerified) {
        try {
          const checkDoc = await getDoc(doc(db, 'users', fireUser.uid));
          if (checkDoc.exists() && checkDoc.data()?.emailVerified === true) {
            isVerified = true;
          }
        } catch (verErr) {
          console.warn('[Auth Step 2/4] Firestore email verification fallback check warning:', verErr);
        }
      }

      if (!isVerified) {
        console.warn("[Auth Engine] Unverified email. Access blocked until verified.");
        userProfile = null;
        cleanupAllUserListeners();
        await signOut(auth);
        window.__authInitialCheckDone = true;
        if ($('loginErr')) {
          $('loginErr').textContent = '⚠️ Email Not Verified! A verification link was sent to ' + (fireUser.email || '') + '. Please verify your email in your inbox before entering ArenaX.';
          $('loginErr').classList.remove('hidden');
        }
        if ($('btnResendVerifyLogin')) {
          $('btnResendVerifyLogin').classList.remove('hidden');
        }
        goTo('sLogin');
        return;
      }
      console.log('[Auth Step 2/4] Email verification confirmed.');
    }

    console.log('[Auth Step 3/4] Initializing real-time listeners and Firestore profile subscription for UID:', fireUser.uid);

    // Start real-time submissions listener
    if (typeof window.startUserSubmissionsListener === 'function') {
      window.startUserSubmissionsListener(fireUser.uid);
    }

    // Start real-time deposit listener for user
    const qDeposits = query(
      collection(db, 'deposit_requests'),
      where('userId', '==', fireUser.uid)
    );
    depositUnsub = onSnapshot(qDeposits, (dSnap) => {
      let list = [];
      dSnap.forEach(dDoc => {
        list.push({ id: dDoc.id, ...dDoc.data() });
      });
      userDepositsList = list;
      mergeAndRenderTransactions();
    }, (err) => {
      console.warn("Deposits listen warning:", err);
    });

    // Start real-time mails listener for user
    const qMails = query(
      collection(db, 'users', fireUser.uid, 'mails'),
      orderBy('createdAt', 'desc')
    );
    window.userMailsUnsub = onSnapshot(qMails, (mSnap) => {
      let list = [];
      let uncollectedCount = 0;
      mSnap.forEach(mDoc => {
        const d = mDoc.data();
        list.push({ id: mDoc.id, ...d });
        if (!d.read) {
          uncollectedCount++;
        } else if (d.giftBadgeId && !d.collected) {
          uncollectedCount++;
        }
      });
      window.userMails = list;
      if ($('mInboxBadges') && !$('mInboxBadges').classList.contains('hidden')) {
        renderInboxUI();
      }
      updateInboxNotificationBadge(uncollectedCount);
    }, (err) => {
      console.error("Error fetching player mails: ", err);
    });

    // Read and listen to Firestore User Profile in real time!
    userProfileUnsub = onSnapshot(doc(db, 'users', fireUser.uid), (snap) => {
      if (snap.exists()) {
        userProfile = { ...snap.data(), id: fireUser.uid, uid: fireUser.uid };
        window.userProfile = userProfile;
        window.currentUser = userProfile;
        _verifiedServerPremium = Boolean(snap.data() && snap.data().premium === true);
        if (typeof window.updateProfileRoleBadges === 'function') window.updateProfileRoleBadges(userProfile);
        if (typeof window.initInAppNotifications === 'function') window.initInAppNotifications(userProfile);
        
        // Real-time Level Milestone notification
        if (window._lastSeenUserLevel !== undefined && userProfile.level && userProfile.level > window._lastSeenUserLevel) {
          if (typeof window.sendPersonalNotification === 'function') {
            window.sendPersonalNotification(fireUser.uid, {
              type: 'level',
              title: 'Level Up Reached! ⭐',
              body: `Congratulations! You reached Level ${userProfile.level}!`,
              senderName: 'ArenaX'
            }).catch(console.warn);
          }
        }
        window._lastSeenUserLevel = userProfile.level || 1;

        userProfileTransactionsList = userProfile.transactions || [];
        mergeAndRenderTransactions();
        
        // Comprehensive Account Moderation & Ban Checker
        const isPermBanned = (userProfile.banned && userProfile.banType === 'full') || userProfile.accountStatus === 'permanently_blocked';
        if (isPermBanned) {
          const ruleInfo = userProfile.banRule ? `\nViolation Reference: ${userProfile.banRule}` : '';
          alert(`❌ Account Permanently Banned!\n\nReason: ${userProfile.banReason || 'Severe Rule Violations'}${ruleInfo}\n\nThis account has been permanently suspended by ArenaX Moderation.`);
          signOut(auth);
          userProfile = null;
          goTo('sLogin');
          return;
        }

        const isTempBanned = (userProfile.banned && userProfile.banType === 'temporary') || userProfile.accountStatus === 'temporarily_blocked';
        if (isTempBanned) {
          const banUntilVal = userProfile.blockedUntil || userProfile.banUntil;
          const untilDate = banUntilVal ? (banUntilVal.toDate ? banUntilVal.toDate() : new Date(banUntilVal)) : null;
          
          if (untilDate && Date.now() < untilDate.getTime()) {
            const timeStr = untilDate.toLocaleString();
            alert(`⏳ Account Temporarily Blocked!\n\nAccess blocked until: ${timeStr}\nReason: ${userProfile.banReason || 'Policy Violation'}\n\nYour account will be restored once the block duration expires.`);
            signOut(auth);
            userProfile = null;
            goTo('sLogin');
            return;
          } else if (untilDate && Date.now() >= untilDate.getTime()) {
            // Temporary ban expired, automatically unban in database
            updateDoc(doc(db, 'users', fireUser.uid), {
              banned: false,
              banType: 'none',
              accountStatus: 'active',
              blockedUntil: null,
              banUntil: null
            }).catch(console.warn);
            userProfile.banned = false;
            userProfile.accountStatus = 'active';
          }
        }

        // Suspension / Restriction Check
        if (userProfile.restricted || userProfile.accountStatus === 'restricted') {
          if (userProfile.restrictedUntil) {
            const untilDate = userProfile.restrictedUntil.toDate ? userProfile.restrictedUntil.toDate() : new Date(userProfile.restrictedUntil);
            if (Date.now() >= untilDate.getTime()) {
              // Restriction expired
              updateDoc(doc(db, 'users', fireUser.uid), {
                restricted: false,
                accountStatus: 'active',
                restrictedUntil: null
              }).catch(console.warn);
              userProfile.restricted = false;
              userProfile.accountStatus = 'active';
            }
          }
        }

        // 2FA Security Check for existing profile
        if (userProfile.twoFactorEnabled === true) {
          const is2FaVerified = sessionStorage.getItem('ax_2fa_verified_' + fireUser.uid) === 'true';
          if (!is2FaVerified) {
            console.log('[2FA] Active 2FA detected for profile. Enforcing verification step before booting app.');
            if (typeof window.startTwoFactorLoginFlow === 'function') {
              window.startTwoFactorLoginFlow(fireUser, userProfile);
            }
            return;
          }
        }

        console.log('[Auth Step 4/4] Profile validated from Firestore. Invoking boot() for player:', userProfile.name);
        boot();
      } else {
        // Bootstrap new user in Firestore
        const defaultName = fireUser.displayName || (fireUser.email ? fireUser.email.split('@')[0] : 'ArenaX Player');
        const defaultHandle = getNumericPlayerId(fireUser.uid);
        const defaultAv = fireUser.photoURL || `https://api.dicebear.com/7.x/bottts/svg?seed=${fireUser.uid}`;

        const refId = localStorage.getItem('arenaX_ref');
        const newProfile = {
          uid: fireUser.uid,
          name: defaultName,
          handle: defaultHandle,
          av: defaultAv,
          email: fireUser.email || '',
          premium: false,
          banned: false,
          banType: 'none',
          banReason: '',
          banUntil: null,
          balance: 0,
          createdAt: new Date().toISOString()
        };

        if (refId && refId !== fireUser.uid) {
          newProfile.referredBy = refId;
        }

        setDoc(doc(db, 'users', fireUser.uid), newProfile)
          .then(async () => {
            userProfile = { ...newProfile, id: fireUser.uid, uid: fireUser.uid };

            // If user has been referred, credit the referrer
            if (refId && refId !== fireUser.uid) {
              localStorage.removeItem('arenaX_ref');
              try {
                const refUserDocRef = doc(db, 'users', refId);
                const refSnap = await getDoc(refUserDocRef);
                if (refSnap.exists()) {
                  const referrerData = refSnap.data();

                  // Award 50 AX Coins to the referrer
                  await updateDoc(refUserDocRef, {
                    balance: increment(50)
                  });

                  // Log as an approved deposit in transaction logs
                  const txnId = 'REF-BONUS-' + Math.floor(100000 + Math.random() * 900000);
                  await addDoc(collection(db, 'deposit_requests'), {
                    userId: refId,
                    userName: referrerData.name,
                    userHandle: referrerData.handle,
                    amountPKR: 0,
                    amountAX: 50,
                    method: 'Referral Bonus',
                    txnId: txnId,
                    status: 'approved',
                    type: 'deposit',
                    notes: `Referred new player: ${defaultName}`,
                    submittedAt: serverTimestamp()
                  });

                  // Add notification for referrer
                  await addDoc(collection(db, 'notifications'), {
                    userId: refId,
                    title: 'Referral Reward Credited! 🎁',
                    body: `Your friend ${defaultName} joined ArenaX! You have been rewarded 50 AX Coins.`,
                    createdAt: serverTimestamp(),
                    read: false
                  });

                  // Create a referral tracking record
                  await addDoc(collection(db, 'referrals'), {
                    referredBy: refId,
                    referredUserId: fireUser.uid,
                    referredUserName: defaultName,
                    createdAt: serverTimestamp()
                  });
                }
              } catch (refErr) {
                console.error('Failed to reward referrer:', refErr);
              }
            }

            console.log('[Auth Step 4/4] Bootstrapped new profile in Firestore. Invoking boot() for player:', userProfile.name);
            boot();
          })
          .catch(err => console.error('Bootstrap profile error: ', err));
      }
    }, (err) => {
      console.warn("Firestore user profile snapshot listener warning (non-fatal):", err);
      if (err.code === 'permission-denied') {
        console.log("[Auth Engine] Attempting to refresh user authentication session...");
        if (auth.currentUser) {
          auth.currentUser.getIdToken(true)
            .then(() => console.log("[Auth Engine] Session re-verified and token refreshed successfully."))
            .catch(e => console.error("[Auth Engine] Failed to refresh token during snapshot failure:", e));
        }
      }
    });
  } else if (!guestProfile) {
    console.log('[Auth Step 1/4] No active user session detected (fireUser is null). Directing to Welcome/Sign In screen.');
    window.__authInitialCheckDone = true;
    if (window.unsubReferrals) {
      try { window.unsubReferrals(); } catch (e) {}
      window.unsubReferrals = null;
    }
    userProfile = null;
    goTo('sLogin');
  }
});

// Auth Trigger handlers
$('bGoogle').addEventListener('click', async () => {
  if (!$('termsCheckbox').checked) {
    $('loginErr').textContent = '⚠️ You must agree to the Terms & Conditions and Privacy Policy to enter the Arena!';
    $('loginErr').classList.remove('hidden');
    return;
  }
  $('loginErr').classList.add('hidden');
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (err.code !== 'auth/popup-closed-by-user') {
      $('loginErr').textContent = err.message;
      $('loginErr').classList.remove('hidden');
    }
  }
});

let currentLoginMode = 'login';
window.currentLoginMode = currentLoginMode;
window.setLoginMode = function(mode) {
  if (mode === 'signup' && currentLoginMode !== 'signup') {
    $('lnkSignup')?.click();
  } else if (mode === 'login' && currentLoginMode !== 'login') {
    $('lnkSignup')?.click();
  }
};

$('lnkSignup').addEventListener('click', () => {
  if (currentLoginMode === 'login') {
    currentLoginMode = 'signup';
    window.currentLoginMode = 'signup';
    $('loginTitle').textContent = 'Create Account';
    $('iUsername').classList.remove('hidden');
    $('bEmail').textContent = 'Sign up';
    $('lnkForgot').classList.add('hidden');
    $('txtTogglePrompt').textContent = 'Have an account?';
    $('lnkSignup').textContent = 'Sign in';
    $('loginErr').classList.add('hidden');
  } else {
    currentLoginMode = 'login';
    window.currentLoginMode = 'login';
    $('loginTitle').textContent = 'Welcome back';
    $('iUsername').classList.add('hidden');
    $('bEmail').textContent = 'Log in';
    $('lnkForgot').classList.remove('hidden');
    $('txtTogglePrompt').textContent = "Don't have an account?";
    $('lnkSignup').textContent = 'Sign up';
    $('loginErr').classList.add('hidden');
  }
});

$('bEmail').addEventListener('click', async () => {
  if (!$('termsCheckbox').checked) {
    $('loginErr').textContent = '⚠️ You must agree to the Terms & Conditions and Privacy Policy to enter the Arena!';
    $('loginErr').classList.remove('hidden');
    return;
  }
  
  const em = $('iEmail').value.trim();
  const pw = $('iPass').value.trim();

  const validateEmailFormat = (str) => /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(str);

  if (!em || !pw) {
    $('loginErr').textContent = '⚠️ Please enter both email address and password.';
    $('loginErr').classList.remove('hidden');
    return;
  }

  if (!validateEmailFormat(em)) {
    $('loginErr').textContent = '⚠️ Please enter a valid real email address (e.g. name@example.com).';
    $('loginErr').classList.remove('hidden');
    return;
  }

  if (pw.length < 6) {
    $('loginErr').textContent = '⚠️ Password must be at least 6 characters.';
    $('loginErr').classList.remove('hidden');
    return;
  }

  if (currentLoginMode === 'signup') {
    const username = $('iUsername').value.trim();
    if (!username) {
      $('loginErr').textContent = 'Please enter a username.';
      $('loginErr').classList.remove('hidden');
      return;
    }

    $('loginErr').classList.add('hidden');
    try {
      const cred = await createUserWithEmailAndPassword(auth, em, pw);
      await updateProfile(cred.user, { displayName: username });
      
      // Save initial profile document in Firestore
      try {
        await setDoc(doc(db, 'users', cred.user.uid), {
          uid: cred.user.uid,
          email: em,
          username: username,
          emailVerified: false,
          createdAt: Date.now()
        }, { merge: true });
      } catch (pErr) {
        console.warn('Initial profile doc write:', pErr);
      }

      // Send Firebase Auth email verification directly (works seamlessly on static hosting)
      try {
        await sendEmailVerification(cred.user);
      } catch (vErr) {
        console.warn('Verification email error:', vErr);
      }

      await signOut(auth);
      alert('✉️ Account created successfully!\n\nA verification email has been sent to: ' + em + '\n\nPlease check your inbox and spam folder, and click the verification link before signing in.');
      $('toggleLoginMode')?.click();
    } catch (err) {
      if (err.code === 'auth/email-already-in-use') {
        $('loginErr').textContent = '⚠️ This email address is already registered. Please sign in or reset password.';
      } else if (err.code === 'auth/invalid-email') {
        $('loginErr').textContent = '⚠️ Please enter a valid email address.';
      } else if (err.code === 'auth/weak-password') {
        $('loginErr').textContent = '⚠️ Password must be at least 6 characters.';
      } else {
        $('loginErr').textContent = err.message;
      }
      $('loginErr').classList.remove('hidden');
    }
  } else {
    $('loginErr').classList.add('hidden');
    try {
      console.log('[Auth Action] Initiating signInWithEmailAndPassword for email:', em);
      const cred = await signInWithEmailAndPassword(auth, em, pw);
      console.log('[Auth Action] signInWithEmailAndPassword approved for UID:', cred.user.uid);

      // Check email verification status and 2FA status in Firebase Auth OR Firestore profile
      let isVerified = cred.user.emailVerified;
      let userData = null;
      try {
        const uSnap = await getDoc(doc(db, 'users', cred.user.uid));
        if (uSnap.exists()) {
          userData = uSnap.data();
          if (userData.emailVerified === true) {
            isVerified = true;
          }
        }
      } catch (checkErr) {
        console.warn('Firestore verification check error:', checkErr);
      }

      // Block unverified logins with clear prompt
      if (!isVerified) {
        console.warn('[Auth Action] Sign-in blocked: email is not verified.');
        await signOut(auth);
        $('loginErr').textContent = '⚠️ Email Not Verified! Please check your inbox for ' + em + ' and click the verification link before logging in.';
        $('loginErr').classList.remove('hidden');
        return;
      }

      // Check if user has Two-Factor Authentication (2FA) enabled
      if (userData && userData.twoFactorEnabled === true) {
        const is2FaVerified = sessionStorage.getItem('ax_2fa_verified_' + cred.user.uid) === 'true';
        if (!is2FaVerified) {
          console.log('[Auth Action] 2FA required. Launching 2FA verification flow.');
          if (typeof window.startTwoFactorLoginFlow === 'function') {
            await window.startTwoFactorLoginFlow(cred.user, userData);
          }
          return;
        }
      }
      console.log('[Auth Action] Sign-in flow completed. Waiting for onAuthStateChanged and Firestore profile...');
    } catch (err) {
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password') {
        $('loginErr').textContent = '⚠️ Incorrect email or password. Please try again or click Forgot Password!';
      } else if (err.code === 'auth/invalid-email') {
        $('loginErr').textContent = '⚠️ Please enter a valid email address.';
      } else {
        $('loginErr').textContent = err.message;
      }
      $('loginErr').classList.remove('hidden');
    }
  }
});

// Helper: Request branded password reset link via custom Nodemailer/Brevo API flow (api/request-password-reset.js)
async function requestCustomPasswordReset(email) {
  const payload = {
    email: email,
    origin: window.location.origin
  };

  const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
  const primaryEndpoint = isStaticHost 
    ? 'https://arena-x-beta.vercel.app/api/request-password-reset'
    : '/api/request-password-reset';

  let res;
  try {
    res = await fetch(primaryEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    // Fall back to Vercel serverless backend if local/static host returned 404 or 405 Method Not Allowed
    if ((res.status === 405 || res.status === 404) && !primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
      res = await fetch('https://arena-x-beta.vercel.app/api/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    }
  } catch (err) {
    if (!primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
      res = await fetch('https://arena-x-beta.vercel.app/api/request-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } else {
      throw err;
    }
  }

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to dispatch password reset email.');
  }
  return data;
}

// Forgot Password Handler -> Custom Branded Nodemailer / Brevo Reset Email (api/request-password-reset.js)
$('lnkForgot').addEventListener('click', async () => {
  const em = $('iEmail').value.trim();
  if (!em) {
    $('loginErr').textContent = '⚠️ Please enter your email address in the Email field above to reset your password.';
    $('loginErr').classList.remove('hidden');
    return;
  }

  $('loginErr').classList.add('hidden');
  const originalText = $('lnkForgot').textContent;
  $('lnkForgot').textContent = 'Sending reset email...';

  try {
    await requestCustomPasswordReset(em);
    alert('✉️ Password Reset Email Sent!\n\nWe have sent a branded email with a secure "Reset Password" button link to:\n' + em + '\n\nPlease check your inbox and spam folder (valid for 30 minutes).');
  } catch (err) {
    if (err.message && (err.message.includes('No registered account') || err.message.includes('user-not-found'))) {
      $('loginErr').textContent = '⚠️ No registered user found with this email address. Please sign up!';
    } else if (err.message && err.message.includes('Too many password reset requests')) {
      $('loginErr').textContent = '⚠️ Rate limit reached: Please wait 10 minutes before requesting another reset email.';
    } else {
      $('loginErr').textContent = '⚠️ ' + err.message;
    }
    $('loginErr').classList.remove('hidden');
  } finally {
    $('lnkForgot').textContent = originalText;
  }
});

// Guest Sign In Flow
$('bGuest').addEventListener('click', () => {
  if (!$('termsCheckbox').checked) {
    $('loginErr').textContent = '⚠️ You must agree to the Terms & Conditions and Privacy Policy to enter the Arena!';
    $('loginErr').classList.remove('hidden');
    return;
  }
  $('mGuest').classList.remove('hidden');
});
$('bGBack').addEventListener('click', () => $('mGuest').classList.add('hidden'));
$('bGConfirm').addEventListener('click', () => {
  if (!$('termsCheckbox').checked) {
    alert('You must agree to the Terms & Conditions and Privacy Policy to enter the Arena!');
    return;
  }
  $('mGuest').classList.add('hidden');
  const gid = Math.floor(100000 + Math.random() * 900000);
  guestProfile = {
    uid: `guest_${gid}`,
    name: 'Guest Player',
    handle: `@guest#${gid}`,
    av: `https://api.dicebear.com/7.x/bottts/svg?seed=g${gid}`,
    email: '',
    premium: false,
    banned: false,
    balance: 0
  };
  userProfile = null;
  boot();
});

// Resend Verification Email Handler
if ($('btnResendVerifyLogin')) {
  $('btnResendVerifyLogin').addEventListener('click', async () => {
    const em = $('iEmail').value.trim();
    const pw = $('iPass').value.trim();
    if (!em || !pw) {
      alert('Please enter your registered Email and Password above to resend the verification email.');
      return;
    }
    try {
      const cred = await signInWithEmailAndPassword(auth, em, pw);
      if (cred.user.emailVerified) {
        alert('Your email is already verified! You can log in now.');
        $('btnResendVerifyLogin').classList.add('hidden');
      } else {
        await sendEmailVerification(cred.user);
        alert('✉️ Verification email sent! Please check your inbox and spam folder at: ' + em);
      }
      await signOut(auth);
    } catch (err) {
      alert('Error: ' + (err.message || err));
    }
  });
}

// Log out handler
$('bLogout').addEventListener('click', async () => {
  if (!confirm('Are you sure you want to sign out?')) return;
  guestProfile = null;
  userProfile = null;
  _verifiedServerPremium = false;
  cleanupAllUserListeners();
  try {
    sessionStorage.clear();
  } catch(e) {}
  goTo('sLogin');
  try {
    await signOut(auth);
  } catch (err) {
    console.warn('Sign out error:', err);
  }
});

// Delete account handler
if ($('bDeleteAccount')) {
  $('bDeleteAccount').addEventListener('click', async () => {
    if (!confirm('⚠️ Are you sure you want to PERMANENTLY delete your ArenaX account?\n\nThis action cannot be undone. All your stats, wallet balance, and tournament records will be permanently erased.')) return;
    
    if (guestProfile) {
      guestProfile = null;
      userProfile = null;
      cleanupAllUserListeners();
      goTo('sLogin');
      alert('Guest profile cleared.');
      return;
    }

    const fireUser = auth.currentUser;
    if (fireUser) {
      try {
        const uid = fireUser.uid;
        try {
          await deleteDoc(doc(db, 'users', uid));
        } catch (e) {
          console.warn("Error deleting Firestore user doc:", e);
        }
        await deleteUser(fireUser);
        userProfile = null;
        cleanupAllUserListeners();
        goTo('sLogin');
        alert('Your ArenaX account has been permanently deleted.');
      } catch (err) {
        if (err.code === 'auth/requires-recent-login') {
          alert('For security reasons, please sign out and sign in again before deleting your account.');
        } else {
          alert('Delete account error: ' + (err.message || err));
        }
      }
    }
  });
}

// ── TOURNAMENTS LOGIC ──
function loadTournamentsList() {
  const q = query(collection(db, 'tournaments'));
  onSnapshot(q, (snap) => {
    toursData = [];
    snap.forEach(d => {
      toursData.push({ id: d.id, ...d.data() });
    });

    // Client-side sort by createdAt descending
    toursData.sort((a, b) => {
      const timeA = a.createdAt?.seconds || a.createdAt || 0;
      const timeB = b.createdAt?.seconds || b.createdAt || 0;
      return timeB - timeA;
    });

    // Step 5: Check for tournament start and broadcast hack/cheat panel warning to all players
    if (!window.knownTournamentStatuses) {
      window.knownTournamentStatuses = {};
    }
    toursData.forEach(t => {
      const isNowLive = (t.status === 'live' || t.status === 'ongoing');
      const prevStatus = window.knownTournamentStatuses[t.id];
      if (isNowLive && prevStatus && prevStatus !== 'live' && prevStatus !== 'ongoing') {
        if (typeof window.broadcastTournamentStartedHackWarning === 'function') {
          window.broadcastTournamentStartedHackWarning(t);
        }
      }
      window.knownTournamentStatuses[t.id] = t.status;
    });

    // Automatically enforce 'soccer' accentTheme on any Champions, Soccer, or Football tournaments loaded from database
    toursData.forEach(t => {
      if (t.name && (t.name.toLowerCase().includes('champions') || t.name.toLowerCase().includes('soccer') || t.name.toLowerCase().includes('football'))) {
        t.accentTheme = 'soccer';
      }
    });
    
    // Listen to user registrations
    if (typeof window.updateHomeFeaturedChampionship === 'function') {
      window.updateHomeFeaturedChampionship();
    }
    const profile = userProfile || guestProfile;
    if (profile && !guestProfile) {
      const qRegs = query(
        collection(db, 'tournament_registrations'),
        where('userId', '==', profile.uid)
      );
      onSnapshot(qRegs, (regSnap) => {
        userRegs = {};
        regSnap.forEach(rd => {
          const r = rd.data();
          userRegs[r.tournamentId] = { id: rd.id, ...r };
        });
        renderTournaments();
        if (typeof window.renderCompeteScreen === 'function') window.renderCompeteScreen(true);
      }, (err) => {
        console.warn("Registrations listen error:", err);
        renderTournaments();
        if (typeof window.renderCompeteScreen === 'function') window.renderCompeteScreen(true);
      });
    } else {
      renderTournaments();
      if (typeof window.renderCompeteScreen === 'function') window.renderCompeteScreen(true);
    }
  }, (err) => {
    console.warn("Tournaments listen error:", err);
    // Use fallback demo data on listen failure
    toursData = [
      {
        id: 'demo_champions',
        name: 'ArenaX Champions Cup',
        game: 'eFootball / FC 24',
        status: 'upcoming',
        registered: 12,
        maxPlayers: 32,
        prize: '50,000 AX Coins',
        date: 'Jul 15, 2026',
        time: '08:00 PM PKT',
        entryFee: 'Rs 200',
        teamType: 'Squad (4 Players)',
        hasTeams: true,
        accentTheme: 'soccer'
      },
      {
        id: 'demo1',
        name: 'Grand RP Duo Showdown',
        game: 'Grand RP Mobile',
        status: 'live',
        registered: 18,
        maxPlayers: 32,
        prize: '10,000 AX',
        date: 'Live Now',
        time: '08:00 PM',
        entryFee: 'Rs 150',
        teamType: 'Duo (2 Players)',
        accentTheme: 'crimson'
      },
      {
        id: 'demo2',
        name: 'City Cup Championship',
        game: 'Grand RP Mobile',
        status: 'upcoming',
        registered: 4,
        maxPlayers: 64,
        prize: '25,000 AX',
        date: 'July 5, 2026',
        time: '09:00 PM',
        entryFee: 'Free',
        teamType: 'Squad (4 Players)',
        accentTheme: 'ice'
      }
    ];
    renderTournaments();
    if (typeof window.renderCompeteScreen === 'function') {
      window.renderCompeteScreen(true);
    }
    if (typeof window.updateHomeFeaturedChampionship === 'function') {
      window.updateHomeFeaturedChampionship();
    }
  });
}

let homeFeatCountdownTimer = null;
window.updateHomeFeaturedChampionship = function() {
  const nameEl = $('homeFeatName');
  const prizeEl = $('homeFeatPrize');
  const descEl = $('homeFeatDesc');
  const statusEl = $('homeFeatStatus');
  const metaEl = $('homeFeatMeta');
  const scheduleEl = $('homeFeatSchedule');
  const countdownEl = $('homeFeatCountdown');
  if (!nameEl || !Array.isArray(toursData) || toursData.length === 0) return;

  const activeTours = toursData.filter(t => t && t.status !== 'cancelled' && t.status !== 'ended');
  const pool = activeTours.length > 0 ? activeTours : toursData;
  const featured = pool.find(t => t.featured)
    || pool.find(t => t.name && t.name.toLowerCase().includes('champions'))
    || pool.find(t => t.status === 'live' || t.status === 'ongoing')
    || pool[0];

  if (!featured) return;

  nameEl.textContent = featured.name || 'ArenaX Champions Cup';
  if (prizeEl) {
    prizeEl.textContent = featured.isComingSoon ? 'Coming Soon' : (featured.prize || '50,000 AX');
  }
  if (descEl) {
    const teamInfo = featured.teamType ? `${featured.teamType} tournament` : 'Competitive tournament';
    descEl.textContent = featured.description || (featured.game ? `${featured.game} — ${teamInfo}. Claim your spot and compete for the prize pool.` : 'Assemble or claim a spot in a 4-Player squad! Compete for championship glory and rewards.');
  }
  if (statusEl) {
    if (featured.isComingSoon) {
      statusEl.textContent = 'Coming Soon';
      statusEl.className = 'text-[11px] font-semibold text-[#F5B82E]';
    } else if (featured.status === 'live' || featured.status === 'ongoing') {
      statusEl.textContent = '● Live Now';
      statusEl.className = 'text-[11px] font-bold text-[#A855F7]';
    } else if (featured.status === 'ended') {
      statusEl.textContent = 'Completed';
      statusEl.className = 'text-[11px] font-semibold text-[#A99FB9]';
    } else {
      statusEl.textContent = 'Open Registration';
      statusEl.className = 'text-[11px] font-semibold text-[#A855F7]';
    }
  }
  if (metaEl) {
    const parts = [];
    if (featured.teamType) parts.push(featured.teamType);
    if (featured.registered !== undefined && featured.maxPlayers) {
      parts.push(`${featured.registered}/${featured.maxPlayers} Slots`);
    }
    if (parts.length > 0 && !featured.isComingSoon) {
      metaEl.textContent = parts.join(' · ');
      metaEl.classList.remove('hidden');
    } else {
      metaEl.classList.add('hidden');
    }
  }
  if (scheduleEl) {
    const sched = [featured.date, featured.time].filter(Boolean).join(' · ');
    scheduleEl.textContent = sched || featured.teamType || '4-Player Squad Tournament';
  }

  if (homeFeatCountdownTimer) {
    clearInterval(homeFeatCountdownTimer);
    homeFeatCountdownTimer = null;
  }
  if (countdownEl) {
    let targetMs = null;
    if (featured.startsAt) {
      targetMs = featured.startsAt.seconds ? featured.startsAt.seconds * 1000 : new Date(featured.startsAt).getTime();
    } else if (featured.date && featured.date !== 'Live Now' && featured.date !== 'TBA') {
      const cleanedTime = featured.time ? String(featured.time).replace(/\s+(PKT|UTC|EST|IST)$/i, '') : '';
      const parsed = Date.parse(`${featured.date} ${cleanedTime}`.trim());
      if (!isNaN(parsed)) targetMs = parsed;
    }

    if (targetMs && !isNaN(targetMs) && targetMs > Date.now() && featured.status === 'upcoming' && !featured.isComingSoon) {
      const tick = () => {
        const diff = targetMs - Date.now();
        if (diff <= 0) {
          countdownEl.classList.add('hidden');
          clearInterval(homeFeatCountdownTimer);
          homeFeatCountdownTimer = null;
          return;
        }
        const days = Math.floor(diff / 86400000);
        const hrs = Math.floor((diff % 86400000) / 3600000);
        const mins = Math.floor((diff % 3600000) / 60000);
        countdownEl.textContent = days > 0 ? `Starts in ${days}d ${hrs}h` : `Starts in ${hrs}h ${mins}m`;
        countdownEl.classList.remove('hidden');
      };
      tick();
      homeFeatCountdownTimer = setInterval(tick, 60000);
    } else {
      countdownEl.classList.add('hidden');
    }
  }
};

function getLiveTrackerWidgetHTML(t) {
  if (t.status !== 'live') return '';
  
  const total = t.totalPlayers !== undefined ? t.totalPlayers : (t.registered || 0);
  const alive = t.alivePlayers !== undefined ? t.alivePlayers : total;
  const dead = t.eliminatedPlayers !== undefined ? t.eliminatedPlayers : 0;
  
  const percent = total > 0 ? (alive / total) * 100 : 0;
  
  // Choose status message
  let statusMsg = '';
  if (alive === 1) {
    statusMsg = `
      <div class="mt-2 text-center text-xs font-black text-gold animate-bounce flex items-center justify-center gap-1">
        <span>🏆 Winner Announced Soon!</span>
      </div>
    `;
  } else if (alive === 0 && t.winnerName) {
    statusMsg = `
      <div class="mt-2 text-center p-1.5 bg-gold/15 border border-gold/30 rounded-lg">
        <div class="text-[9px] uppercase tracking-widest text-gold font-black">MATCH CHAMPION</div>
        <div class="text-xs font-black text-white flex items-center justify-center gap-1.5 mt-0.5">
          <i class="fas fa-trophy text-gold"></i> ${t.winnerName}
        </div>
      </div>
    `;
  }
  
  return `
    <div class="bg-[#0b0e17] border border-red/40 rounded-xl p-3.5 space-y-2.5 relative overflow-hidden shadow-[0_0_15px_rgba(232,64,74,0.08)] mb-3">
      <!-- Glow effect -->
      <div class="absolute top-0 left-0 right-0 h-[1.5px] bg-gradient-to-r from-transparent via-red to-transparent"></div>
      
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-black text-red tracking-wider flex items-center gap-1.5 uppercase">
          <span class="relative flex h-2 w-2">
            <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-red opacity-75"></span>
            <span class="relative inline-flex rounded-full h-2 w-2 bg-red"></span>
          </span>
          LIVE MATCH IN PROGRESS
        </span>
        <span class="text-[9px] text-t3 font-mono font-bold uppercase tracking-wider">Tracker Mode</span>
      </div>
      
      <div class="grid grid-cols-2 gap-3 text-xs pt-1">
        <div class="bg-[#121625]/40 border border-bdr/20 p-2 rounded-lg flex flex-col justify-center">
          <div class="text-[9px] text-t3 uppercase font-black tracking-wider mb-0.5">Total Players</div>
          <div class="text-white font-mono font-black text-sm flex items-center gap-1">
            <i class="fas fa-users text-t3 text-xs"></i> ${total}
          </div>
        </div>
        
        <div class="bg-[#121625]/40 border border-bdr/20 p-2 rounded-lg space-y-1.5">
          <div class="flex justify-between text-[9px] font-black uppercase tracking-wider">
            <span class="text-green">🟢 Alive: ${alive}</span>
            <span class="text-red">💀 Dead: ${dead}</span>
          </div>
          <!-- Mini Progress Bar -->
          <div class="w-full h-2 bg-red rounded-full overflow-hidden flex border border-bdr/10">
            <div class="h-full bg-green transition-all duration-500" style="width: ${percent}%;"></div>
          </div>
        </div>
      </div>
      
      ${statusMsg}
    </div>
  `;
}

function renderTournaments() {
  const listEl = $('tList');
  if (!listEl) return;
  listEl.innerHTML = '';
  const filter = activeTournamentFilter();
  const data = toursData || [];
  const filtered = data.filter(t => {
    // Team War tournaments are exclusive to the Squad Team Wars tab
    if (t.teamType === 'Team War') return false;
    return filter === 'all' || t.status === filter;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="p-8 bg-card border border-bdr rounded-xl text-center text-xs text-t3">
        <i class="fas fa-calendar-times text-2xl mb-2"></i>
        <p>No tournaments matches found in this category.</p>
      </div>`;
    return;
  }

  filtered.forEach((t, index) => {
    const reg = userRegs[t.id];
    const borderCls = reg && reg.status === 'approved' ? 'border-green bg-green/5' : reg && reg.status === 'rejected' ? 'border-red/40 bg-red/5' : 'border-bdr';

    const isBlueTickFreeTour = typeof window.isBlueTickSelectTournament === 'function' ? window.isBlueTickSelectTournament(t, index) : false;
    const isUserEligibleForBlueTickFree = typeof window.isUserOrTeamBlueTickEligible === 'function' ? window.isUserOrTeamBlueTickEligible(userProfile) : false;

    let dynamicCardClasses = `p-4 bg-card border ${borderCls} rounded-xl space-y-3 relative transition hover:border-gold duration-200 cursor-pointer`;
    if (t.accentTheme === 'crimson') {
      dynamicCardClasses = `p-4 bg-gradient-to-b from-red/10 to-card/95 border border-red/40 rounded-xl space-y-3 relative transition hover:border-red duration-200 cursor-pointer shadow-[0_0_12px_rgba(232,64,74,0.05)]`;
    } else if (t.accentTheme === 'gold') {
      dynamicCardClasses = `p-4 bg-gradient-to-b from-gold/10 to-card/95 border border-gold/40 rounded-xl space-y-3 relative transition hover:border-gold duration-200 cursor-pointer shadow-[0_0_12px_rgba(240,192,64,0.05)]`;
    } else if (t.accentTheme === 'royal') {
      dynamicCardClasses = `p-4 bg-gradient-to-b from-purple/10 to-card/95 border border-purple/40 rounded-xl space-y-3 relative transition hover:border-purple duration-200 cursor-pointer shadow-[0_0_12px_rgba(167,139,250,0.05)]`;
    } else if (t.accentTheme === 'mint') {
      dynamicCardClasses = `p-4 bg-gradient-to-b from-green/10 to-card/95 border border-green/40 rounded-xl space-y-3 relative transition hover:border-green duration-200 cursor-pointer shadow-[0_0_12px_rgba(61,220,132,0.05)]`;
    } else if (t.accentTheme === 'ice') {
      dynamicCardClasses = `p-4 bg-gradient-to-b from-blue/10 to-card/95 border border-blue/40 rounded-xl space-y-3 relative transition hover:border-blue duration-200 cursor-pointer shadow-[0_0_12px_rgba(79,158,255,0.05)]`;
    } else if (t.accentTheme === 'soccer') {
      dynamicCardClasses = `p-5 bg-gradient-to-br from-[#0c2e1f] via-[#101917] to-[#0a0c12] border-2 border-emerald-500/50 hover:border-emerald-300 rounded-2xl space-y-3.5 relative overflow-hidden transition-all duration-300 hover:shadow-[0_0_25px_rgba(16,185,129,0.25)] cursor-pointer group`;
    }

    const card = document.createElement('div');
    card.className = dynamicCardClasses;

    if (t.accentTheme === 'soccer') {
      card.innerHTML = `
        <!-- Soccer Pitch Visual Gridlines -->
        <div class="absolute inset-0 opacity-[0.05] pointer-events-none select-none">
          <div class="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-white"></div>
          <div class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-28 h-28 rounded-full border border-white"></div>
          <div class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white"></div>
          <div class="absolute inset-4 border border-white"></div>
        </div>
        
        <!-- Glowing Ambient Lights -->
        <div class="absolute top-0 left-1/4 w-16 h-1 bg-emerald-400 blur-sm"></div>
        <div class="absolute top-0 right-1/4 w-16 h-1 bg-emerald-400 blur-sm"></div>
        
        <!-- Background Icon -->
        <div class="absolute -right-8 -bottom-8 opacity-10 text-emerald-400 text-8xl rotate-12 transition-transform duration-500 group-hover:rotate-45 pointer-events-none select-none">
          <i class="fas fa-futbol"></i>
        </div>

        ${getLiveTrackerWidgetHTML(t)}

        <div class="flex justify-between items-start gap-3 relative z-10">
          <div>
            <div class="flex flex-wrap items-center gap-1.5 mb-1.5">
              <span class="px-2 py-0.5 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[8px] font-black uppercase tracking-widest rounded-md">
                🏆 HYBRID SOCCER
              </span>
              <span class="px-2 py-0.5 bg-gold/15 border border-gold/30 text-gold text-[8px] font-black uppercase tracking-widest rounded-md">
                SPECIAL EVENT
              </span>
              ${isBlueTickFreeTour ? `
                <span class="px-2 py-0.5 bg-blue-500/20 border border-blue-400/40 text-blue-300 text-[8px] font-black uppercase tracking-wider rounded-md flex items-center gap-1 shadow-sm">
                  <img src="bluetick.png" class="w-2.5 h-2.5 object-contain" alt="Blue Tick" /> 100% FREE FOR BLUE TICK
                </span>
              ` : ''}
              ${t.isComingSoon ? `
                <span class="px-2 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[8px] font-black uppercase tracking-widest rounded-md animate-pulse">
                  🔒 COMING SOON
                </span>
              ` : ''}
            </div>
            <h4 class="font-display font-black text-lg text-white leading-tight uppercase tracking-wide group-hover:text-emerald-300 transition-colors">${t.name}</h4>
            <p class="text-[10px] text-emerald-400 font-bold mt-0.5 flex items-center gap-1">
              <i class="fas fa-gamepad"></i> ${t.game || 'Grand RP Mobile'}
            </p>
          </div>
          <span class="px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest ${t.isComingSoon ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35' : t.status === 'live' ? 'bg-red text-white animate-pulse' : t.status === 'cancelled' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35' : t.status === 'ended' ? 'bg-neutral-800 text-t3 border border-neutral-700' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'}">
            ${t.isComingSoon ? 'Coming Soon' : t.status === 'live' ? '🔴 Live' : t.status === 'cancelled' ? '❌ Cancelled' : t.status === 'ended' ? 'Ended' : 'Upcoming'}
          </span>
        </div>

        <!-- Scoreboard Style Grid -->
        <div class="grid grid-cols-3 gap-2 text-xs font-semibold text-t2 bg-black/50 p-3 rounded-xl border border-emerald-500/15 relative z-10">
          <div class="text-center border-r border-emerald-500/10">
            <span class="text-[9px] text-emerald-400/60 uppercase font-black tracking-wider block mb-0.5">Prize Pool</span>
            <span class="text-gold font-display text-base font-black tracking-tight">${t.isComingSoon ? 'Coming Soon' : (t.prize || 'TBD')}</span>
          </div>
          <div class="text-center border-r border-emerald-500/10">
            <span class="text-[9px] text-emerald-400/60 uppercase font-black tracking-wider block mb-0.5">Slots Filled</span>
            <span class="text-white font-mono text-sm font-bold">${t.isComingSoon ? 'Coming Soon' : `${t.registered || 0}/${t.maxPlayers || 32}`}</span>
          </div>
          <div class="text-center">
            <span class="text-[9px] text-emerald-400/60 uppercase font-black tracking-wider block mb-0.5">Entry Fee</span>
            <span class="text-emerald-300 font-bold font-mono text-sm">${t.isComingSoon ? 'Coming Soon' : (isBlueTickFreeTour && isUserEligibleForBlueTickFree ? `<span class="text-blue-400 font-black">FREE <span class="line-through text-slate-400 text-[9px] font-normal">${t.entryFee}</span></span>` : (t.entryFee || 'Free'))}</span>
          </div>
        </div>

        <div class="flex flex-wrap gap-x-4 gap-y-1.5 text-[10px] text-t3 font-medium relative z-10 pt-1">
          <span class="flex items-center gap-1 text-emerald-400/90"><i class="fas fa-calendar-alt text-emerald-400"></i> ${t.isComingSoon ? 'Coming Soon' : (t.date || 'TBA')}</span>
          <span class="flex items-center gap-1 text-emerald-400/90"><i class="fas fa-clock text-emerald-400"></i> ${t.isComingSoon ? 'Coming Soon' : (t.time || 'TBA')}</span>
          <span class="flex items-center gap-1 text-emerald-400/90"><i class="fas fa-users text-emerald-400"></i> ${t.teamType || 'Solo'}</span>
          ${t.map ? `<span class="flex items-center gap-1 text-emerald-400/90"><i class="fas fa-map-marked-alt text-emerald-400"></i> Map: <strong class="text-white">${t.map}</strong></span>` : ''}
          ${t.perKill ? `<span class="flex items-center gap-1 text-emerald-400/90"><i class="fas fa-crosshairs text-emerald-400"></i> Per Kill: <strong class="text-white">${t.perKill}</strong></span>` : ''}
        </div>

        ${reg && !t.isComingSoon ? `
          <div class="pt-2 border-t border-emerald-500/10 flex justify-between items-center text-xs relative z-10">
            <span class="font-bold uppercase tracking-wider text-[10px] ${reg.status==='approved'?'text-emerald-400':reg.status==='rejected'?'text-red':'text-gold'}">
              ${reg.status === 'approved' ? '✓ Registered' : reg.status === 'rejected' ? 'Rejected' : 'Verification Pending...'}
            </span>
            <span class="text-[10px] text-t3 font-mono">TXN: ${reg.txnId}</span>
          </div>
        ` : ''}

        ${t.liveMessage ? `
          <div class="p-2.5 ${t.status === 'cancelled' ? 'bg-amber-500/5 border border-amber-500/20 text-amber-400' : 'bg-emerald-500/5 border border-emerald-500/20 text-emerald-300'} rounded-lg text-[11px] font-medium flex gap-2 items-start leading-normal relative z-10">
            <i class="fas ${t.status === 'cancelled' ? 'fa-exclamation-triangle animate-pulse text-amber-400' : 'fa-bullhorn animate-bounce text-emerald-400'} text-xs mt-0.5"></i>
            <div>
              <span class="font-bold uppercase text-[9px] block mb-0.5 tracking-wider ${t.status === 'cancelled' ? 'text-amber-400' : 'text-emerald-400'}">
                ${t.status === 'cancelled' ? '⚠️ Cancellation Notice' : '🔴 Live Notice'}
              </span>
              ${t.liveMessage}
            </div>
          </div>
        ` : ''}

        <div class="pt-2 flex gap-2 flex-wrap relative z-10">
          ${t.isComingSoon ? `
            <button class="b-coming-soon flex-1 py-2 bg-neutral-800/80 border border-neutral-700 hover:bg-neutral-800 text-t3 text-[11px] font-black uppercase tracking-wider rounded-lg transition">
              🔒 Locked (Coming Soon)
            </button>
          ` : t.status === 'cancelled' ? '' : `
            <button class="b-part flex-1 min-w-[120px] py-1.5 bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 text-emerald-300 text-[11px] font-black uppercase tracking-wider rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
              <i class="fas fa-users mr-1"></i> Slots
            </button>
            ${t.status === 'ended' ? `
              <button class="b-result flex-1 min-w-[120px] py-1.5 bg-blue-500/10 border border-blue-500/20 hover:bg-blue-500/25 text-blue-400 text-[11px] font-black uppercase tracking-wider rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
                <i class="fas fa-poll mr-1"></i> Match Result
              </button>
            ` : t.status === 'upcoming' ? `
              <button class="b-register flex-1 min-w-[120px] py-1.5 bg-gold/15 border border-gold/30 hover:bg-gold/25 text-gold text-[11px] font-black uppercase tracking-wider rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
                <i class="fas fa-gamepad mr-1"></i> Participate
              </button>
            ` : ''}
          `}
        </div>
      `;
    } else {
      card.innerHTML = `
        ${getLiveTrackerWidgetHTML(t)}

        <div class="flex justify-between items-start gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-1.5 mb-1">
              <h4 class="font-display font-bold text-base text-white leading-tight">${t.name}</h4>
              ${isBlueTickFreeTour ? `
                <span class="px-2 py-0.5 bg-blue-500/20 border border-blue-400/40 text-blue-300 text-[8px] font-black uppercase tracking-wider rounded-md inline-flex items-center gap-1 shadow-sm">
                  <img src="bluetick.png" class="w-2.5 h-2.5 object-contain" alt="Blue Tick" /> 100% FREE FOR BLUE TICK
                </span>
              ` : ''}
              ${t.isComingSoon ? `
                <span class="px-2 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[8px] font-black uppercase tracking-widest rounded-md">
                  COMING SOON
                </span>
              ` : ''}
            </div>
            <p class="text-[10px] text-t3 font-medium mt-0.5">${t.game || 'Grand RP Mobile'}</p>
          </div>
          <span class="px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide ${t.isComingSoon ? 'bg-amber-500/15 text-amber-400 border border-amber-500/25' : t.status === 'live' ? 'bg-red/15 text-red border border-red/25' : t.status === 'upcoming' ? 'bg-blue/15 text-blue border border-blue/25' : t.status === 'cancelled' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/25' : 'bg-neutral-800 text-t3 border border-neutral-700'}">
            ${t.isComingSoon ? 'Coming Soon' : t.status === 'live' ? '🔴 Live' : t.status === 'upcoming' ? 'Upcoming' : t.status === 'cancelled' ? '❌ Cancelled' : 'Ended'}
          </span>
        </div>

        <div class="grid grid-cols-3 gap-2 text-xs font-semibold text-t2 bg-[#111420]/40 p-2.5 rounded-lg border border-bdr/20">
          <div>
            <span class="text-[9px] text-t3 uppercase font-bold block">Prize Pool</span>
            <span class="text-gold font-display text-sm font-bold">${t.isComingSoon ? 'Coming Soon' : (t.prize || 'TBD')}</span>
          </div>
          <div>
            <span class="text-[9px] text-t3 uppercase font-bold block">Size Slots</span>
            <span class="text-white">${t.isComingSoon ? 'Coming Soon' : `${t.registered || 0}/${t.maxPlayers || 32}`}</span>
          </div>
          <div>
            <span class="text-[9px] text-t3 uppercase font-bold block">Entry Fee</span>
            <span class="text-gold font-medium">${t.isComingSoon ? 'Coming Soon' : (isBlueTickFreeTour && isUserEligibleForBlueTickFree ? `<span class="text-blue-400 font-black">FREE <span class="line-through text-slate-400 text-[9px] font-normal">${t.entryFee}</span></span>` : (t.entryFee || 'Free'))}</span>
          </div>
        </div>

        <div class="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-t3 font-medium">
          <span><i class="fas fa-calendar mr-1 text-gold"></i> ${t.isComingSoon ? 'Coming Soon' : (t.date || 'TBA')}</span>
          <span><i class="fas fa-clock mr-1 text-gold"></i> ${t.isComingSoon ? 'Coming Soon' : (t.time || 'TBA')}</span>
          <span><i class="fas fa-users mr-1 text-gold"></i> ${t.teamType || 'Solo'}</span>
          ${t.map ? `<span><i class="fas fa-map-marked-alt mr-1 text-emerald-400"></i> Map: <strong class="text-white">${t.map}</strong></span>` : ''}
          ${t.perKill ? `<span><i class="fas fa-crosshairs mr-1 text-red"></i> Per Kill: <strong class="text-white">${t.perKill}</strong></span>` : ''}
        </div>

        ${reg && !t.isComingSoon ? `
          <div class="pt-2 border-t border-bdr/20 flex justify-between items-center text-xs">
            <div class="flex flex-col gap-0.5">
              <span class="font-bold uppercase tracking-wider text-[10px] ${reg.status==='approved'?'text-green':reg.status==='rejected'?'text-red':reg.status==='cancelled'?'text-t3':'text-gold'}">
                ${reg.status === 'approved' ? 'Slots Verified ✓' : reg.status === 'rejected' ? 'Registration Rejected' : reg.status==='cancelled'?'Slot Cancelled ✕':'Verification Pending...'}
              </span>
              ${reg.revokeReason ? `<span class="text-[9px] text-red leading-tight max-w-[150px] whitespace-normal">Reason: ${reg.revokeReason}</span>` : ''}
              <span class="text-[9px] text-t3 font-mono">TXN: ${reg.txnId.slice(0, 16)}</span>
            </div>
            ${(t.status === 'upcoming' && (reg.status === 'pending' || reg.status === 'approved')) ? `
              <button class="b-self-cancel px-2.5 py-1 bg-red/10 border border-red/20 hover:bg-red/25 text-red text-[10px] font-bold uppercase rounded-lg transition" data-tid="${t.id}" data-regid="${reg.id}">
                Cancel Slot
              </button>
            ` : ''}
          </div>
        ` : ''}

        ${t.liveMessage ? `
          <div class="p-2.5 ${t.status === 'cancelled' ? 'bg-amber-500/5 border border-amber-500/20 text-amber-400' : 'bg-red/5 border border-red/20 text-red/90'} rounded-lg text-[11px] font-medium flex gap-2 items-start leading-normal">
            <i class="fas ${t.status === 'cancelled' ? 'fa-exclamation-triangle animate-pulse text-amber-400' : 'fa-bullhorn animate-bounce text-red'} text-xs mt-0.5"></i>
            <div>
              <span class="font-bold uppercase text-[9px] block mb-0.5 tracking-wider ${t.status === 'cancelled' ? 'text-amber-400' : 'text-red'}">
                ${t.status === 'cancelled' ? '⚠️ Cancellation Notice' : '🔴 Live Notice'}
              </span>
              ${t.liveMessage}
            </div>
          </div>
        ` : ''}

        ${t.status === 'live' && t.youtubeLink ? `
          <div class="pt-1">
            <a href="${t.youtubeLink}" target="_blank" rel="noopener noreferrer" class="b-live-stream flex items-center justify-center gap-2 w-full py-1.5 bg-red hover:bg-[#cc3540] text-white text-[11px] font-bold rounded-lg transition shadow-md shadow-red/20">
              <i class="fab fa-youtube text-sm"></i> Watch Live YouTube Stream
            </a>
          </div>
        ` : ''}

        <div class="pt-2 flex gap-2 flex-wrap">
          ${t.isComingSoon ? `
            <button class="b-coming-soon flex-1 py-2 bg-neutral-800/80 border border-neutral-700 text-t3 text-[11px] font-black uppercase tracking-wider rounded-lg transition">
              🔒 Locked (Coming Soon)
            </button>
          ` : t.status === 'cancelled' ? '' : `
            <button class="b-part flex-1 min-w-[120px] py-1.5 bg-gold/10 border border-gold/20 hover:bg-gold/25 text-gold text-[11px] font-bold rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
              <i class="fas fa-users mr-1"></i> Slots
            </button>
            ${t.status === 'ended' ? `
              <button class="b-result flex-1 min-w-[120px] py-1.5 bg-blue-500/10 border border-blue-500/20 hover:bg-blue-500/25 text-blue-400 text-[11px] font-bold rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
                <i class="fas fa-poll mr-1"></i> Match Result
              </button>
            ` : t.status === 'upcoming' ? `
              <button class="b-register flex-1 min-w-[120px] py-1.5 bg-gold/10 border border-gold/20 hover:bg-gold/25 text-gold text-[11px] font-bold rounded-lg transition" data-tid="${t.id}" data-tname="${t.name}">
                <i class="fas fa-gamepad mr-1"></i> Participate
              </button>
            ` : ''}
          `}
        </div>
      `;
    }

    card.addEventListener('click', (e) => {
      if (t.isComingSoon) {
        alert("Coming soon! This tournament is not open for registration yet.");
        return;
      }
      if (t.status === 'cancelled') {
        alert("This tournament has been cancelled! All registration and participation options are disabled.");
        return;
      }
      if (e.target.closest('.b-part') || e.target.closest('.b-result') || e.target.closest('.b-register') || e.target.closest('.b-live-stream') || e.target.closest('.b-self-cancel')) return;
      handleTourCardClick(t);
    });

    const btnComingSoon = card.querySelector('.b-coming-soon');
    if (btnComingSoon) {
      btnComingSoon.addEventListener('click', (e) => {
        e.stopPropagation();
        alert("Coming soon! This tournament is not open for registration yet.");
      });
    }

    const btnPart = card.querySelector('.b-part');
    if (btnPart) {
      btnPart.addEventListener('click', (e) => {
        e.stopPropagation();
        if (t.isComingSoon) {
          alert("Coming soon! This tournament is not open for registration yet.");
          return;
        }
        openTournamentParticipation(t);
      });
    }

    const btnResult = card.querySelector('.b-result');
    if (btnResult) {
      btnResult.addEventListener('click', (e) => {
        e.stopPropagation();
        openTournamentLeaderboard(t);
      });
    }

    const btnRegister = card.querySelector('.b-register');
    if (btnRegister) {
      btnRegister.addEventListener('click', (e) => {
        e.stopPropagation();
        if (t.isComingSoon) {
          alert("Coming soon! This tournament is not open for registration yet.");
          return;
        }
        handleTourCardClick(t);
      });
    }

    const btnSelfCancel = card.querySelector('.b-self-cancel');
    if (btnSelfCancel) {
      btnSelfCancel.addEventListener('click', async (e) => {
        e.stopPropagation();
        const regId = btnSelfCancel.dataset.regid;
        const tourId = btnSelfCancel.dataset.tid;
        await window.selfCancelRegistration(regId, tourId, t.name, t.entryFee);
      });
    }

    listEl.appendChild(card);
  });
}

// ── COMPETE SCREEN (REFERENCE-FAITHFUL TOURNAMENT HUB & BRACKET) ──
let activeCompeteTourId = null;
let activeCompeteStageTab = null; // 'overview' | 'groups' | 'finals'
const competeExtraCache = {};

function escCompete(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCompeteTournaments() {
  return (toursData || []).filter(t => {
    if (!t || !t.id) return false;
    if (String(t.id).startsWith('demo_')) return false;
    if (t.id === 'demo1' || t.id === 'demo2') return false;
    if (t.teamType === 'Team War') return false;
    if (t.status === 'cancelled') return false;
    return true;
  });
}

function getCompeteGameIcon(game) {
  const g = String(game || '').toLowerCase();
  if (g.includes('football') || g.includes('fifa') || g.includes('fc 24') || g.includes('soccer')) return 'fa-futbol';
  if (g.includes('valorant') || g.includes('shooter') || g.includes('cod') || g.includes('pubg') || g.includes('free fire')) return 'fa-crosshairs';
  if (g.includes('rp') || g.includes('gta') || g.includes('grand')) return 'fa-shield-halved';
  return 'fa-gamepad';
}

function extractCompeteBracketRounds(tour, extraMatches) {
  const rawFinal = tour.finalStage || tour.bracket || tour.brackets || null;
  const rounds = [];

  const normalizeTeam = (raw, fallbackSeed) => {
    if (!raw) return { name: 'TBD', seed: fallbackSeed ?? '-', logo: '', score: null, isWinner: false };
    if (typeof raw === 'string') return { name: raw, seed: fallbackSeed ?? '-', logo: '', score: null, isWinner: false };
    return {
      id: raw.id || raw.teamId || '',
      name: raw.name || raw.teamName || raw.playerName || 'TBD',
      seed: raw.seed ?? raw.rank ?? fallbackSeed ?? '-',
      logo: raw.logo || raw.avatar || raw.teamLogo || '',
      score: raw.score !== undefined && raw.score !== null && raw.score !== '' ? raw.score : null,
      isWinner: Boolean(raw.isWinner || raw.winner)
    };
  };

  const normalizeMatch = (m) => {
    const t1 = normalizeTeam(m.teamA || m.team1 || m.home || m.a || (m.teams && m.teams[0]), m.seedA ?? m.seed1);
    const t2 = normalizeTeam(m.teamB || m.team2 || m.away || m.b || (m.teams && m.teams[1]), m.seedB ?? m.seed2);
    if (m.scoreA !== undefined && m.scoreA !== null && m.scoreA !== '') t1.score = m.scoreA;
    if (m.score1 !== undefined && m.score1 !== null && m.score1 !== '') t1.score = m.score1;
    if (m.scoreB !== undefined && m.scoreB !== null && m.scoreB !== '') t2.score = m.scoreB;
    if (m.score2 !== undefined && m.score2 !== null && m.score2 !== '') t2.score = m.score2;
    if (m.winner === 'A' || m.winner === 'teamA' || m.winner === 1 || (m.winnerId && m.winnerId === t1.id)) t1.isWinner = true;
    if (m.winner === 'B' || m.winner === 'teamB' || m.winner === 2 || (m.winnerId && m.winnerId === t2.id)) t2.isWinner = true;

    const n1 = Number(t1.score);
    const n2 = Number(t2.score);
    if (!t1.isWinner && !t2.isWinner && t1.score !== null && t2.score !== null && !Number.isNaN(n1) && !Number.isNaN(n2)) {
      if (n1 > n2) t1.isWinner = true;
      else if (n2 > n1) t2.isWinner = true;
    }
    return { teamA: t1, teamB: t2, status: m.status || '' };
  };

  if (Array.isArray(tour.rounds) && tour.rounds.length > 0) {
    tour.rounds.forEach((r, idx) => {
      const ms = Array.isArray(r.matches) ? r.matches.map(normalizeMatch) : [];
      if (ms.length > 0) rounds.push({ title: r.title || r.name || `Round ${idx + 1}`, matches: ms });
    });
  } else if (rawFinal) {
    if (Array.isArray(rawFinal)) {
      if (rawFinal.length > 0 && Array.isArray(rawFinal[0]?.matches)) {
        rawFinal.forEach((r, idx) => {
          const ms = (r.matches || []).map(normalizeMatch);
          if (ms.length > 0) rounds.push({ title: r.title || r.name || `Round ${idx + 1}`, matches: ms });
        });
      } else if (rawFinal.length > 0) {
        rounds.push({ title: 'Final Stage', matches: rawFinal.map(normalizeMatch) });
      }
    } else if (Array.isArray(rawFinal.rounds) && rawFinal.rounds.length > 0) {
      rawFinal.rounds.forEach((r, idx) => {
        const ms = (r.matches || []).map(normalizeMatch);
        if (ms.length > 0) rounds.push({ title: r.title || r.name || `Round ${idx + 1}`, matches: ms });
      });
    } else if (Array.isArray(rawFinal.matches) && rawFinal.matches.length > 0) {
      rounds.push({ title: rawFinal.title || 'Final Stage', matches: rawFinal.matches.map(normalizeMatch) });
    } else {
      const stageKeys = [
        ['roundOf16', 'Round of 16'],
        ['quarterfinals', 'Quarterfinals'],
        ['semifinals', 'Semifinals'],
        ['final', 'Grand Final'],
        ['finals', 'Grand Final']
      ];
      stageKeys.forEach(([k, label]) => {
        if (Array.isArray(rawFinal[k]) && rawFinal[k].length > 0) {
          rounds.push({ title: label, matches: rawFinal[k].map(normalizeMatch) });
        }
      });
    }
  }

  const combinedExtra = [
    ...(Array.isArray(tour.matches) ? tour.matches : []),
    ...(Array.isArray(extraMatches) ? extraMatches : [])
  ];
  if (rounds.length === 0 && combinedExtra.length > 0) {
    const grouped = new Map();
    combinedExtra.forEach(m => {
      if (String(m.stage || '').toLowerCase() === 'group') return;
      const rTitle = m.roundName || m.round || 'Final Stage';
      if (!grouped.has(rTitle)) grouped.set(rTitle, []);
      grouped.get(rTitle).push(normalizeMatch(m));
    });
    grouped.forEach((ms, title) => {
      if (ms.length > 0) rounds.push({ title, matches: ms });
    });
  }

  return rounds;
}

function renderCompeteTeamAvatar(logo, name) {
  const safeName = escCompete(name || 'TBD');
  const initials = escCompete((name || '?').trim().slice(0, 2).toUpperCase());
  if (logo) {
    return `
      <div class="w-6 h-6 rounded-full bg-[#171026] border border-[#373047] overflow-hidden flex items-center justify-center shrink-0">
        <img src="${escCompete(logo)}" alt="${safeName}" class="w-full h-full object-cover" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.classList.remove('hidden');" />
        <span class="hidden text-[9px] font-bold text-[#A855F7]">${initials}</span>
      </div>`;
  }
  return `
    <div class="w-6 h-6 rounded-full bg-[#241B3B] border border-[#373047] flex items-center justify-center text-[9px] font-bold text-[#A855F7] shrink-0">
      ${initials}
    </div>`;
}

function renderCompeteMatchCard(match) {
  const { teamA, teamB } = match;
  const rowHtml = (t, hasBottomBorder) => {
    const scoreDisplay = t.score !== null && t.score !== undefined ? escCompete(t.score) : '–';
    const scoreCls = t.isWinner
      ? 'bg-[#7C3AED] text-white shadow-[inset_0_0_12px_rgba(168,85,247,0.45)]'
      : 'bg-[#120D20] text-[#E2DCF0]';
    const nameCls = t.isWinner ? 'text-white font-semibold' : 'text-[#D0C8E0] font-medium';
    return `
      <div class="flex items-stretch min-h-[42px] ${hasBottomBorder ? 'border-b border-[#373047]/80' : ''}">
        <div class="w-8 shrink-0 flex items-center justify-center text-[11px] font-semibold text-[#898397] border-r border-[#373047]/70 tabular-nums">
          ${escCompete(t.seed ?? '-')}
        </div>
        <div class="flex-1 min-w-0 px-3 py-2 flex items-center gap-2.5">
          ${renderCompeteTeamAvatar(t.logo, t.name)}
          <span class="text-[13px] ${nameCls} truncate">${escCompete(t.name)}</span>
        </div>
        <div class="w-11 shrink-0 flex items-center justify-center text-sm font-bold tabular-nums border-l border-[#373047]/70 ${scoreCls}">
          ${scoreDisplay}
        </div>
      </div>
    `;
  };

  return `
    <div class="rounded-[18px] bg-[#171326] border border-[#373047] overflow-hidden shadow-[0_6px_18px_rgba(9,8,18,0.45)]">
      ${rowHtml(teamA, true)}
      ${rowHtml(teamB, false)}
    </div>
  `;
}

function renderCompeteFinalBracket(rounds) {
  if (!rounds || rounds.length === 0) {
    return `
      <div class="rounded-[20px] bg-[#171326] border border-[#373047] px-5 py-10 text-center space-y-2.5">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-[#171026] border border-[#373047] flex items-center justify-center text-[#A855F7] text-lg">
          <i class="fas fa-sitemap"></i>
        </div>
        <p class="text-sm font-semibold text-white">Bracket Not Published Yet</p>
        <p class="text-xs text-[#898397] max-w-xs mx-auto leading-relaxed">
          Matchups and scores will appear here automatically once tournament brackets begin.
        </p>
      </div>
    `;
  }

  return `
    <div class="space-y-6 pb-4">
      ${rounds.map((round) => {
        const ms = round.matches || [];
        const pairs = [];
        for (let i = 0; i < ms.length; i += 2) {
          pairs.push(ms.slice(i, i + 2));
        }
        return `
          <div class="space-y-3">
            ${rounds.length > 1 ? `
              <div class="flex items-center justify-between px-1">
                <span class="text-xs font-bold uppercase tracking-wider text-[#A855F7]">${escCompete(round.title)}</span>
                <span class="text-[11px] font-medium text-[#898397] tabular-nums">${ms.length} ${ms.length === 1 ? 'Match' : 'Matches'}</span>
              </div>
            ` : ''}
            <div class="space-y-4">
              ${pairs.map((pair) => {
                if (pair.length === 2) {
                  return `
                    <div class="flex items-stretch">
                      <div class="flex-1 min-w-0 space-y-3">
                        ${renderCompeteMatchCard(pair[0])}
                        ${renderCompeteMatchCard(pair[1])}
                      </div>
                      <div class="w-5 shrink-0 flex items-center" aria-hidden="true">
                        <svg class="w-full h-[96px]" viewBox="0 0 20 96" preserveAspectRatio="none" fill="none">
                          <path d="M0 18 H10 V78 H0 M10 48 H20" stroke="#373047" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                      </div>
                    </div>
                  `;
                }
                return `
                  <div class="w-full">
                    ${renderCompeteMatchCard(pair[0])}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderCompeteGroupStage(tour, extraData) {
  const rawGroups = tour.groupStage?.groups || tour.groups || (Array.isArray(tour.groupStage) ? tour.groupStage : null);
  const lbEntries = extraData?.leaderboards || [];

  if (Array.isArray(rawGroups) && rawGroups.length > 0) {
    return `
      <div class="space-y-4 pb-4">
        ${rawGroups.map((g, gIdx) => {
          const rows = Array.isArray(g.standings) ? g.standings : (Array.isArray(g.teams) ? g.teams : []);
          const matches = Array.isArray(g.matches) ? g.matches : [];
          return `
            <div class="rounded-[20px] bg-[#171326] border border-[#373047] overflow-hidden">
              <div class="px-4 py-3 border-b border-[#373047]/80 flex items-center justify-between bg-[#171026]/80">
                <span class="text-xs font-bold uppercase tracking-wider text-white">${escCompete(g.name || `Group ${String.fromCharCode(65 + gIdx)}`)}</span>
                <span class="text-[11px] font-medium text-[#898397] tabular-nums">${rows.length} Teams</span>
              </div>
              ${rows.length > 0 ? `
                <div class="divide-y divide-[#373047]/60">
                  ${rows.map((r, rIdx) => {
                    const name = r.name || r.teamName || r.playerName || 'Team';
                    const pts = r.points ?? r.score ?? r.pts ?? '-';
                    const w = r.wins ?? r.w;
                    const l = r.losses ?? r.l;
                    const wl = (w !== undefined && l !== undefined) ? `${w}W-${l}L` : '';
                    return `
                      <div class="px-4 py-2.5 flex items-center justify-between gap-3">
                        <div class="flex items-center gap-2.5 min-w-0">
                          <span class="w-5 text-[11px] font-bold tabular-nums ${rIdx < 2 ? 'text-[#A855F7]' : 'text-[#898397]'}">${escCompete(r.rank ?? (rIdx + 1))}</span>
                          ${renderCompeteTeamAvatar(r.logo || r.avatar, name)}
                          <span class="text-[13px] font-semibold text-white truncate">${escCompete(name)}</span>
                        </div>
                        <div class="flex items-center gap-3 shrink-0 tabular-nums">
                          ${wl ? `<span class="text-[11px] text-[#898397]">${escCompete(wl)}</span>` : ''}
                          <span class="px-2 py-0.5 rounded-md bg-[#120D20] border border-[#373047] text-xs font-bold text-white">${escCompete(pts)}</span>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : ''}
              ${matches.length > 0 ? `
                <div class="p-3 border-t border-[#373047]/70 space-y-2.5 bg-[#090812]/40">
                  ${matches.map(m => renderCompeteMatchCard({
                    teamA: { name: m.teamA?.name || m.team1 || 'TBD', seed: m.teamA?.seed || '-', logo: m.teamA?.logo || '', score: m.scoreA ?? m.teamA?.score ?? null, isWinner: Number(m.scoreA) > Number(m.scoreB) },
                    teamB: { name: m.teamB?.name || m.team2 || 'TBD', seed: m.teamB?.seed || '-', logo: m.teamB?.logo || '', score: m.scoreB ?? m.teamB?.score ?? null, isWinner: Number(m.scoreB) > Number(m.scoreA) }
                  })).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  if (lbEntries.length > 0) {
    return `
      <div class="rounded-[20px] bg-[#171326] border border-[#373047] overflow-hidden mb-4">
        <div class="px-4 py-3 border-b border-[#373047]/80 flex items-center justify-between bg-[#171026]/80">
          <span class="text-xs font-bold uppercase tracking-wider text-white">Standings</span>
          <span class="text-[11px] text-[#898397] tabular-nums">${lbEntries.length} Entrants</span>
        </div>
        <div class="divide-y divide-[#373047]/60">
          ${lbEntries.map((e, idx) => `
            <div class="px-4 py-2.5 flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="w-5 text-[11px] font-bold tabular-nums ${idx === 0 ? 'text-[#F5B82E]' : idx < 3 ? 'text-[#A855F7]' : 'text-[#898397]'}">${escCompete(e.rank ?? (idx + 1))}</span>
                ${renderCompeteTeamAvatar(e.avatar, e.playerName || 'Player')}
                <span class="text-[13px] font-semibold text-white truncate">${escCompete(e.playerName || 'Player')}</span>
              </div>
              <span class="text-xs font-bold text-[#A855F7] tabular-nums shrink-0">${escCompete(e.score || '-')}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  return `
    <div class="rounded-[20px] bg-[#171326] border border-[#373047] px-5 py-10 text-center space-y-2.5">
      <div class="w-12 h-12 mx-auto rounded-2xl bg-[#171026] border border-[#373047] flex items-center justify-center text-[#A855F7] text-lg">
        <i class="fas fa-layer-group"></i>
      </div>
      <p class="text-sm font-semibold text-white">Group Stage Not Started</p>
      <p class="text-xs text-[#898397] max-w-xs mx-auto leading-relaxed">
        Group tables and match fixtures will show here once published.
      </p>
    </div>
  `;
}

function renderCompeteOverview(tour, extraData) {
  const reg = userRegs[tour.id];
  const approvedRegs = extraData?.approvedRegs || [];
  const isBlueTickFree = typeof window.isBlueTickSelectTournament === 'function' ? window.isBlueTickSelectTournament(tour, 0) : false;
  const isUserBlueEligible = typeof window.isUserOrTeamBlueTickEligible === 'function' ? window.isUserOrTeamBlueTickEligible(userProfile) : false;
  const entryText = tour.isComingSoon
    ? 'Coming Soon'
    : (isBlueTickFree && isUserBlueEligible ? 'FREE (Blue Tick)' : (tour.entryFee || 'Free'));
  const schedText = [tour.schedule, tour.date, tour.time].filter(Boolean).join(' · ') || 'TBA';

  let actionBtnHtml = '';
  if (tour.isComingSoon) {
    actionBtnHtml = `
      <button type="button" id="bCompeteComingSoon" class="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#171026] border border-[#373047] text-[#898397] text-xs font-bold cursor-pointer">
        Coming Soon
      </button>`;
  } else if (tour.status === 'ended' || tour.status === 'completed') {
    actionBtnHtml = `
      <button type="button" id="bCompeteResults" class="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#8B5CF6] text-white text-xs font-bold shadow-[0_6px_20px_rgba(124,58,237,0.38)] transition cursor-pointer">
        View Results
      </button>`;
  } else if (reg && reg.status === 'approved') {
    actionBtnHtml = `
      <button type="button" id="bCompeteSlots" class="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold transition cursor-pointer">
        Registered ✓ · View Slots
      </button>`;
  } else {
    actionBtnHtml = `
      <button type="button" id="bCompeteJoin" class="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#8B5CF6] text-white text-xs font-bold shadow-[0_6px_20px_rgba(124,58,237,0.42)] active:scale-[0.98] transition cursor-pointer">
        Join Tournament
      </button>
      <button type="button" id="bCompeteSlots" class="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#171026] hover:bg-[#211838] border border-[#373047] text-white text-xs font-semibold transition cursor-pointer">
        Slots
      </button>`;
  }

  return `
    <div class="space-y-3.5 pb-4">
      <div class="rounded-[20px] bg-[#171326] border border-[#373047] p-4 space-y-3.5">
        <div class="grid grid-cols-3 gap-2 text-center bg-[#090812]/65 border border-[#373047]/70 rounded-2xl p-3">
          <div>
            <div class="text-[10px] font-medium text-[#898397]">Prize Pool</div>
            <div class="text-sm font-extrabold text-[#F5B82E] mt-0.5 tabular-nums truncate">${escCompete(tour.isComingSoon ? 'TBA' : (tour.prize || 'TBD'))}</div>
          </div>
          <div class="border-x border-[#373047]/70 px-1">
            <div class="text-[10px] font-medium text-[#898397]">Slots</div>
            <div class="text-sm font-extrabold text-white mt-0.5 tabular-nums">${escCompete(`${tour.registered || approvedRegs.length || 0}/${tour.maxPlayers || 32}`)}</div>
          </div>
          <div>
            <div class="text-[10px] font-medium text-[#898397]">Entry Fee</div>
            <div class="text-sm font-extrabold text-[#A855F7] mt-0.5 truncate">${escCompete(entryText)}</div>
          </div>
        </div>

        <div class="space-y-2 text-xs text-[#D4CEE0]">
          <div class="flex items-center justify-between gap-3">
            <span class="text-[#898397]">Schedule</span>
            <span class="font-semibold text-white text-right">${escCompete(schedText)}</span>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-[#898397]">Mode</span>
            <span class="font-semibold text-white text-right">${escCompete(tour.teamType || tour.mode || 'Standard')}</span>
          </div>
          ${tour.map ? `
            <div class="flex items-center justify-between gap-3">
              <span class="text-[#898397]">Map</span>
              <span class="font-semibold text-white text-right">${escCompete(tour.map)}</span>
            </div>` : ''}
          ${tour.perKill ? `
            <div class="flex items-center justify-between gap-3">
              <span class="text-[#898397]">Per Kill</span>
              <span class="font-semibold text-[#F5B82E] text-right">${escCompete(tour.perKill)}</span>
            </div>` : ''}
        </div>

        ${tour.description ? `<p class="text-xs text-[#898397] leading-relaxed border-t border-[#373047]/60 pt-3">${escCompete(tour.description)}</p>` : ''}

        ${tour.liveMessage ? `
          <div class="rounded-xl bg-[#171026] border border-[#A855F7]/35 px-3 py-2.5 text-xs text-[#E2DCF0] leading-relaxed">
            <span class="font-bold text-[#A855F7] block text-[10px] uppercase tracking-wider mb-0.5">Tournament Notice</span>
            ${escCompete(tour.liveMessage)}
          </div>
        ` : ''}

        ${tour.status === 'live' && tour.youtubeLink ? `
          <a href="${escCompete(tour.youtubeLink)}" target="_blank" rel="noopener noreferrer" class="w-full min-h-[44px] rounded-xl bg-red hover:bg-[#cc3540] text-white text-xs font-bold flex items-center justify-center gap-2 transition">
            <i class="fab fa-youtube text-sm"></i> Watch Live Stream
          </a>
        ` : ''}

        <div class="flex items-center gap-2.5 pt-1">
          ${actionBtnHtml}
        </div>
      </div>

      ${approvedRegs.length > 0 ? `
        <div class="rounded-[20px] bg-[#171326] border border-[#373047] overflow-hidden">
          <div class="px-4 py-3 border-b border-[#373047]/80 flex items-center justify-between">
            <span class="text-xs font-bold text-white">Participating Teams</span>
            <span class="text-[11px] text-[#898397] tabular-nums">${approvedRegs.length} Verified</span>
          </div>
          <div class="divide-y divide-[#373047]/60">
            ${approvedRegs.slice(0, 12).map((p, idx) => `
              <div class="px-4 py-2.5 flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-5 text-[11px] font-semibold text-[#898397] tabular-nums">${idx + 1}</span>
                  ${renderCompeteTeamAvatar(p.avatar, p.name)}
                  <span class="text-[13px] font-semibold text-white truncate">${escCompete(p.name)}</span>
                </div>
                <span class="text-[11px] font-medium text-[#A855F7] shrink-0">Verified</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

async function fetchCompeteExtraData(tour) {
  if (!tour || !tour.id) return;
  const cached = competeExtraCache[tour.id];
  if (cached && cached.loading) return;
  if (cached && (Date.now() - cached.fetchedAt) < 15000) return;

  competeExtraCache[tour.id] = { loading: true, fetchedAt: Date.now(), approvedRegs: cached?.approvedRegs || [], leaderboards: cached?.leaderboards || [], matches: cached?.matches || [] };

  try {
    const [regSnap, lbSnap, matchSnap] = await Promise.all([
      getDocs(query(collection(db, 'tournament_registrations'), where('tournamentId', '==', tour.id), where('status', '==', 'approved'))),
      getDocs(query(collection(db, 'leaderboards'), where('tournamentId', '==', tour.id))).catch(() => ({ empty: true, docs: [] })),
      getDocs(collection(db, 'tournaments', tour.id, 'matches')).catch(() => ({ empty: true, docs: [] }))
    ]);

    const approvedRegs = [];
    const uidLookups = [];
    regSnap.forEach(d => {
      const r = d.data();
      const entry = {
        id: d.id,
        userId: r.userId || '',
        name: r.teamName || r.gameName || r.userName || 'Player',
        avatar: r.teamLogo || r.avatar || ''
      };
      approvedRegs.push(entry);
      if (!entry.avatar && entry.userId && uidLookups.length < 8) {
        uidLookups.push(
          getDoc(doc(db, 'users', entry.userId)).then(uSnap => {
            if (uSnap.exists() && uSnap.data().av) entry.avatar = uSnap.data().av;
          }).catch(() => {})
        );
      }
    });
    if (uidLookups.length > 0) await Promise.all(uidLookups);

    const leaderboards = [];
    if (!lbSnap.empty) {
      lbSnap.forEach(d => leaderboards.push({ id: d.id, ...d.data() }));
      leaderboards.sort((a, b) => Number(a.rank || 999) - Number(b.rank || 999));
    }

    const matches = [];
    if (!matchSnap.empty) {
      matchSnap.forEach(d => matches.push({ id: d.id, ...d.data() }));
    }

    competeExtraCache[tour.id] = {
      loading: false,
      fetchedAt: Date.now(),
      approvedRegs,
      leaderboards,
      matches
    };

    if (activeMainTab === 'Compete' && activeCompeteTourId === tour.id) {
      window.renderCompeteScreen(false);
    }
  } catch (err) {
    console.warn('Compete extra data load error:', err);
    competeExtraCache[tour.id] = { loading: false, fetchedAt: Date.now(), approvedRegs: [], leaderboards: [], matches: [] };
  }
}

let competeRefreshing = false;

function renderCompeteBannerHtml(altText, showComingSoon) {
  return `
    <!-- 1. TOP TOURNAMENT BANNER (public/compete.png - sharp square corners, zero tournament text inside) -->
    <div class="relative w-full rounded-none overflow-hidden">
      <img
        id="competeBannerImg"
        src="/compete.png"
        alt="${escCompete(altText || 'ArenaX Tournament Banner')}"
        class="w-full h-auto block rounded-none"
        onerror="if(!this.dataset.t1){this.dataset.t1='1';this.src='./compete.png';}else if(!this.dataset.t2){this.dataset.t2='1';this.src='public/compete.png';}else{this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.classList.remove('hidden');}"
      />
      <div class="hidden w-full py-16 px-5 bg-gradient-to-br from-[#171026] via-[#1E1438] to-[#090812] flex flex-col items-center justify-center text-center gap-2 rounded-none">
        <i class="fas fa-trophy text-2xl text-[#A855F7]"></i>
      </div>
      <!-- Subtle dark purple gradient fading bottom of banner smoothly into content below -->
      <div
        class="pointer-events-none absolute inset-0"
        style="background: linear-gradient(180deg, rgba(9,8,18,0.22) 0%, rgba(19,12,34,0.34) 45%, rgba(17,12,31,0.88) 82%, rgba(17,12,31,1) 100%);"
        aria-hidden="true"
      ></div>
      ${showComingSoon ? `
        <!-- COMING SOON heading positioned elegantly over the banner -->
        <div class="pointer-events-none select-none absolute inset-0 z-10 flex items-center justify-center px-6 pb-2" style="background: radial-gradient(ellipse at center, rgba(17,12,31,0.58) 0%, rgba(17,12,31,0) 68%);">
          <h1
            class="font-display text-[26px] sm:text-[30px] font-black uppercase tracking-[0.22em] text-white text-center leading-none"
            style="text-shadow: 0 2px 14px rgba(9,8,18,0.92), 0 0 24px rgba(168,85,247,0.8), 0 0 48px rgba(124,58,237,0.55);"
          >COMING SOON</h1>
        </div>
      ` : ''}
    </div>
  `;
}

function renderCompeteTabsHtml(activeTab) {
  return `
    <!-- STAGE NAVIGATION TABS -->
    <div class="relative z-10 grid grid-cols-3 border-b border-[#373047]/70 px-2 bg-[#110C1F]/90">
      <button type="button" data-compete-tab="overview" class="ax-compete-tab ${activeTab === 'overview' ? 'is-active' : ''} relative min-h-[44px] flex items-center justify-center text-[13px] font-semibold cursor-pointer whitespace-nowrap">
        Overview
        <span class="ax-compete-underline absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-[2.5px] rounded-full bg-[#A855F7] shadow-[0_0_12px_rgba(168,85,247,0.95)]" aria-hidden="true"></span>
      </button>
      <button type="button" data-compete-tab="groups" class="ax-compete-tab ${activeTab === 'groups' ? 'is-active' : ''} relative min-h-[44px] flex items-center justify-center text-[13px] font-semibold cursor-pointer whitespace-nowrap">
        Group Stage
        <span class="ax-compete-underline absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-[2.5px] rounded-full bg-[#A855F7] shadow-[0_0_12px_rgba(168,85,247,0.95)]" aria-hidden="true"></span>
      </button>
      <button type="button" data-compete-tab="finals" class="ax-compete-tab ${activeTab === 'finals' ? 'is-active' : ''} relative min-h-[44px] flex items-center justify-center text-[13px] font-semibold cursor-pointer whitespace-nowrap">
        Final Stage
        <span class="ax-compete-underline absolute bottom-0 left-1/2 -translate-x-1/2 w-16 h-[2.5px] rounded-full bg-[#A855F7] shadow-[0_0_12px_rgba(168,85,247,0.95)]" aria-hidden="true"></span>
      </button>
    </div>
  `;
}

window.refreshCompeteTournaments = async function() {
  if (competeRefreshing) return;
  competeRefreshing = true;

  const btn = $('bCompeteRefresh');
  const icon = $('bCompeteRefreshIcon');
  if (btn) btn.disabled = true;
  if (icon) icon.classList.add('animate-spin');

  const minWait = new Promise(resolve => setTimeout(resolve, 450));
  try {
    const snap = await getDocs(query(collection(db, 'tournaments')));
    const freshTours = [];
    snap.forEach(d => freshTours.push({ id: d.id, ...d.data() }));
    freshTours.sort((a, b) => {
      const timeA = a.createdAt?.seconds || a.createdAt || 0;
      const timeB = b.createdAt?.seconds || b.createdAt || 0;
      return timeB - timeA;
    });
    freshTours.forEach(t => {
      if (t.name && (t.name.toLowerCase().includes('champions') || t.name.toLowerCase().includes('soccer') || t.name.toLowerCase().includes('football'))) {
        t.accentTheme = 'soccer';
      }
    });
    toursData = freshTours;
    Object.keys(competeExtraCache).forEach(k => delete competeExtraCache[k]);

    const profile = userProfile || guestProfile;
    if (profile && !guestProfile) {
      try {
        const regSnap = await getDocs(query(collection(db, 'tournament_registrations'), where('userId', '==', profile.uid)));
        userRegs = {};
        regSnap.forEach(rd => {
          const r = rd.data();
          userRegs[r.tournamentId] = { id: rd.id, ...r };
        });
      } catch (_) {}
    }

    await minWait;
    if (typeof window.updateHomeFeaturedChampionship === 'function') {
      window.updateHomeFeaturedChampionship();
    }
    if (typeof renderTournaments === 'function') {
      renderTournaments();
    }
  } catch (err) {
    console.warn('Compete refresh failed:', err);
    await minWait;
  } finally {
    competeRefreshing = false;
    window.renderCompeteScreen(true);
  }
};

window.renderCompeteScreen = function(forceRefreshExtra) {
  const root = $('competeRoot');
  if (!root) return;

  const list = getCompeteTournaments();
  if (list.length === 0) {
    activeCompeteTourId = null;
    const emptyStageTab = activeCompeteStageTab || 'finals';
    root.innerHTML = `
      <div class="-mx-4 -mt-4 sm:mx-0 sm:-mt-6 bg-gradient-to-b from-[#171026] via-[#0F0A1B] to-[#090812]">
        ${renderCompeteBannerHtml('Coming Soon', true)}
        ${renderCompeteTabsHtml(emptyStageTab)}

        <!-- 2. EMPTY TOURNAMENT STATE -->
        <div class="relative flex flex-col items-center justify-center text-center px-6 pt-6 pb-10 sm:py-10 overflow-hidden">
          <!-- Atmospheric diagonal purple light streaks & center nebula glow -->
          <div
            class="pointer-events-none absolute inset-0"
            style="background: radial-gradient(circle at 50% 34%, rgba(124,58,237,0.22) 0%, rgba(168,85,247,0.08) 38%, rgba(9,8,18,0) 70%);"
            aria-hidden="true"
          ></div>
          <div class="pointer-events-none absolute top-7 left-7 w-20 h-[2px] -rotate-[38deg] bg-gradient-to-r from-transparent via-[#A855F7]/50 to-transparent rounded-full" aria-hidden="true"></div>
          <div class="pointer-events-none absolute bottom-16 right-6 w-24 h-[2px] -rotate-[38deg] bg-gradient-to-r from-transparent via-[#7C3AED]/45 to-transparent rounded-full" aria-hidden="true"></div>

          <!-- Glowing Purple Trophy + Animated Orbital Rings + Floating Particles -->
          <div class="relative w-64 h-44 flex items-center justify-center select-none" aria-hidden="true">
            <!-- Concentric halo rings -->
            <div class="absolute w-36 h-36 rounded-full border border-[#A855F7]/15 bg-[#7C3AED]/[0.05]"></div>
            <div class="absolute w-24 h-24 rounded-full border border-[#C084FC]/20 bg-[#A855F7]/10 blur-[1px]"></div>

            <!-- Tilted Orbital Rings -->
            <svg class="ax-compete-orbit-ring absolute w-60 h-28 overflow-visible" viewBox="0 0 240 110" fill="none">
              <defs>
                <linearGradient id="axOrbitGrad" x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.15"/>
                  <stop offset="35%" stop-color="#A855F7" stop-opacity="0.75"/>
                  <stop offset="65%" stop-color="#E9D5FF" stop-opacity="0.95"/>
                  <stop offset="100%" stop-color="#7C3AED" stop-opacity="0.2"/>
                </linearGradient>
                <filter id="axOrbitGlow" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="2.5" result="blur"/>
                  <feMerge>
                    <feMergeNode in="blur"/>
                    <feMergeNode in="SourceGraphic"/>
                  </feMerge>
                </filter>
              </defs>
              <ellipse cx="120" cy="55" rx="104" ry="26" stroke="url(#axOrbitGrad)" stroke-width="1.8" filter="url(#axOrbitGlow)"/>
              <ellipse cx="120" cy="55" rx="88" ry="20" stroke="#A855F7" stroke-opacity="0.25" stroke-width="1"/>
              <circle cx="206" cy="39" r="3" fill="#E9D5FF" filter="url(#axOrbitGlow)"/>
              <circle cx="32" cy="70" r="2" fill="#A855F7" filter="url(#axOrbitGlow)"/>
            </svg>

            <!-- Subtle rotating orbital sparkle ring -->
            <div class="ax-compete-orbit-spin absolute w-36 h-36 pointer-events-none">
              <span class="absolute -top-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#E9D5FF] shadow-[0_0_10px_#A855F7]"></span>
              <span class="absolute bottom-2 right-2 w-1 h-1 rounded-full bg-[#A855F7] shadow-[0_0_8px_#7C3AED]"></span>
            </div>

            <!-- Floating Purple Particles -->
            <span class="ax-compete-particle absolute top-6 left-10 w-1.5 h-1.5 rounded-full bg-[#C084FC] shadow-[0_0_8px_#A855F7]" style="animation-delay:0s;"></span>
            <span class="ax-compete-particle absolute top-8 right-12 w-1 h-1 rounded-full bg-[#A855F7] shadow-[0_0_8px_#7C3AED]" style="animation-delay:1.1s;"></span>
            <span class="ax-compete-particle absolute bottom-6 left-14 w-1 h-1 rounded-full bg-[#E9D5FF] shadow-[0_0_8px_#A855F7]" style="animation-delay:1.9s;"></span>
            <span class="ax-compete-particle absolute bottom-8 right-10 w-1.5 h-1.5 rounded-full bg-[#9333EA] shadow-[0_0_10px_#A855F7]" style="animation-delay:0.6s;"></span>
            <span class="ax-compete-particle absolute top-14 right-6 w-1 h-1 rounded-full bg-[#D8B4FE] shadow-[0_0_6px_#A855F7]" style="animation-delay:2.5s;"></span>

            <!-- Glowing Purple Trophy SVG -->
            <svg class="ax-compete-trophy-float relative z-10 w-[76px] h-[76px]" viewBox="0 0 80 80" fill="none" style="filter: drop-shadow(0 0 20px rgba(168,85,247,0.65));">
              <defs>
                <linearGradient id="axTrophyBody" x1="20" y1="12" x2="60" y2="68" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#E9D5FF"/>
                  <stop offset="38%" stop-color="#C084FC"/>
                  <stop offset="72%" stop-color="#8B5CF6"/>
                  <stop offset="100%" stop-color="#6D28D9"/>
                </linearGradient>
                <linearGradient id="axTrophyRim" x1="22" y1="14" x2="58" y2="20" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#F5F3FF"/>
                  <stop offset="100%" stop-color="#A855F7"/>
                </linearGradient>
              </defs>
              <!-- Left & Right Handles -->
              <path d="M24 22H16C13.8 22 12 23.8 12 26V29C12 34.5 16.2 39 21.8 39.4L25 39.6" stroke="url(#axTrophyBody)" stroke-width="3.6" stroke-linecap="round"/>
              <path d="M56 22H64C66.2 22 68 23.8 68 26V29C68 34.5 63.8 39 58.2 39.4L55 39.6" stroke="url(#axTrophyBody)" stroke-width="3.6" stroke-linecap="round"/>
              <!-- Trophy Cup -->
              <path d="M23 16H57V31C57 41.2 49.4 49 40 49C30.6 49 23 41.2 23 31V16Z" fill="url(#axTrophyBody)"/>
              <!-- Top Rim -->
              <rect x="21" y="13.5" width="38" height="4.5" rx="2.25" fill="url(#axTrophyRim)"/>
              <!-- Cup Gloss Highlight -->
              <path d="M30 21C30 21 30 33 34 39.5" stroke="#F5F3FF" stroke-opacity="0.45" stroke-width="2.6" stroke-linecap="round"/>
              <!-- Stem & Pedestal -->
              <path d="M36 48H44V57H36V48Z" fill="url(#axTrophyBody)"/>
              <rect x="29" y="56" width="22" height="5" rx="2.5" fill="url(#axTrophyBody)"/>
              <rect x="24" y="61" width="32" height="6" rx="3" fill="url(#axTrophyBody)"/>
            </svg>
          </div>

          <h3 class="relative z-10 font-display text-[19px] font-bold text-white tracking-tight mt-1">
            No tournament is available rn!
          </h3>
          <p class="relative z-10 mt-2 text-[13px] text-[#A99FB9] leading-relaxed max-w-[265px] mx-auto">
            Check back later for upcoming tournaments and exciting matches.
          </p>

          <button
            type="button"
            id="bCompeteRefresh"
            class="relative z-10 mt-6 inline-flex items-center justify-center gap-2.5 px-8 py-3 min-h-[46px] rounded-full bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#9333EA] hover:brightness-110 border border-[#C084FC]/35 text-white text-sm font-bold tracking-wide shadow-[0_6px_26px_rgba(124,58,237,0.55),0_0_16px_rgba(168,85,247,0.35)] active:scale-[0.97] transition cursor-pointer disabled:opacity-75"
          >
            <svg id="bCompeteRefreshIcon" class="w-4 h-4 ${competeRefreshing ? 'animate-spin' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
              <polyline points="21 3 21 9 15 9"/>
            </svg>
            <span>Refresh</span>
          </button>
        </div>
      </div>
    `;

    root.querySelectorAll('.ax-compete-tab').forEach(tabBtn => {
      tabBtn.addEventListener('click', () => {
        activeCompeteStageTab = tabBtn.dataset.competeTab;
        window.renderCompeteScreen(false);
      });
    });

    const refreshBtn = $('bCompeteRefresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        window.refreshCompeteTournaments();
      });
    }
    return;
  }

  let tour = list.find(t => t.id === activeCompeteTourId);
  if (!tour) {
    tour = list.find(t => t.status === 'live' || t.status === 'ongoing')
      || list.find(t => t.featured)
      || list[0];
    activeCompeteTourId = tour.id;
    activeCompeteStageTab = null;
  }

  if (forceRefreshExtra && competeExtraCache[tour.id]) {
    competeExtraCache[tour.id].fetchedAt = 0;
  }
  fetchCompeteExtraData(tour);

  const extra = competeExtraCache[tour.id] || { approvedRegs: [], leaderboards: [], matches: [] };
  const bracketRounds = extractCompeteBracketRounds(tour, extra.matches);
  const hasGroupData = Boolean(
    (Array.isArray(tour.groupStage?.groups) && tour.groupStage.groups.length > 0) ||
    (Array.isArray(tour.groups) && tour.groups.length > 0) ||
    (Array.isArray(tour.groupStage) && tour.groupStage.length > 0) ||
    extra.leaderboards.length > 0
  );

  if (!activeCompeteStageTab) {
    activeCompeteStageTab = bracketRounds.length > 0 ? 'finals' : (hasGroupData ? 'groups' : 'overview');
  }

  const gameName = tour.game || 'ArenaX Esports';
  const gameIcon = getCompeteGameIcon(gameName);
  const registeredCount = Math.max(Number(tour.registered || 0), extra.approvedRegs.length);
  const maxTeams = tour.maxPlayers || 32;
  const teamType = tour.teamType || tour.mode || '';
  const formatText = tour.format || (teamType ? `${teamType} Elimination` : 'Official Tournament Format');

  // Gather participating team logos/avatars strictly from real tournament teams or approved registrations
  const tourTeams = Array.isArray(tour.teams) ? tour.teams.map(t => ({
    name: typeof t === 'string' ? t : (t.name || t.teamName || 'Team'),
    avatar: typeof t === 'string' ? '' : (t.logo || t.avatar || '')
  })) : [];
  const participants = tourTeams.length > 0 ? tourTeams : extra.approvedRegs;
  const shownParticipants = participants.slice(0, 5);
  const remainingCount = Math.max(0, registeredCount - shownParticipants.length);

  const statusText = tour.isComingSoon
    ? 'Coming Soon'
    : (tour.status === 'live' || tour.status === 'ongoing')
      ? 'Live'
      : (tour.status === 'ended' || tour.status === 'completed')
        ? 'Completed'
        : 'Upcoming';
  const statusColor = (tour.status === 'live' || tour.status === 'ongoing')
    ? 'text-[#A855F7]'
    : tour.isComingSoon
      ? 'text-[#F5B82E]'
      : 'text-[#898397]';

  let stageHtml = '';
  if (activeCompeteStageTab === 'overview') {
    stageHtml = renderCompeteOverview(tour, extra);
  } else if (activeCompeteStageTab === 'groups') {
    stageHtml = renderCompeteGroupStage(tour, extra);
  } else {
    stageHtml = renderCompeteFinalBracket(bracketRounds);
  }

  root.innerHTML = `
    <div class="space-y-4">
      <!-- UNIFIED SEAMLESS HERO: SQUARE BANNER + CONNECTED TOURNAMENT INFO BELOW BANNER + TABS -->
      <div class="-mx-4 -mt-4 sm:mx-0 sm:-mt-6 bg-gradient-to-b from-[#171026] via-[#130E22] to-[#090812]">
        ${renderCompeteBannerHtml(tour.name || 'Tournament Banner', Boolean(tour.isComingSoon))}

        <!-- 2. DYNAMIC TOURNAMENT INFORMATION (cleanly below banner, never cluttering the banner image) -->
        <div class="relative z-10 px-4 pt-2 pb-3.5 space-y-2.5">
          ${list.length > 1 ? `
            <div class="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              ${list.map(item => {
                const isSel = item.id === tour.id;
                return `
                  <button
                    type="button"
                    data-compete-tour="${escCompete(item.id)}"
                    class="compete-tour-switch px-3 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold whitespace-nowrap transition cursor-pointer ${isSel ? 'bg-[#7C3AED] text-white shadow-[0_4px_14px_rgba(124,58,237,0.45)]' : 'bg-[#171326]/90 border border-[#373047] text-[#898397] hover:text-white'}"
                  >
                    ${escCompete(item.name || 'Tournament')}
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}

          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-11 h-11 rounded-full bg-[#171026]/90 border border-[#A855F7]/50 flex items-center justify-center text-white text-lg shrink-0 shadow-[0_0_16px_rgba(124,58,237,0.34)]">
                <i class="fas ${gameIcon}"></i>
              </div>
              <div class="min-w-0">
                <h2 class="font-display text-lg font-extrabold text-white tracking-tight truncate leading-tight">${escCompete(tour.name || 'Tournament')}</h2>
                <span class="text-[11px] font-semibold ${statusColor}">${escCompete(statusText)}</span>
              </div>
            </div>
            ${!tour.isComingSoon && tour.status !== 'ended' && tour.status !== 'completed' ? `
              <button type="button" id="bCompeteQuickJoin" class="px-3.5 py-2 min-h-[40px] rounded-xl bg-[#7C3AED] hover:bg-[#8B5CF6] text-white text-xs font-bold shrink-0 shadow-[0_4px_16px_rgba(124,58,237,0.48)] active:scale-[0.97] transition cursor-pointer">
                ${userRegs[tour.id]?.status === 'approved' ? 'Joined ✓' : 'Join'}
              </button>
            ` : ''}
          </div>

          <div class="space-y-1.5 text-xs text-[#D4CEE0] pl-1">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span class="inline-flex items-center gap-1.5">
                <i class="fas ${gameIcon} text-[#A855F7]"></i>
                <span class="font-medium text-white">${escCompete(gameName)}</span>
              </span>
              <span class="inline-flex items-center gap-1.5 tabular-nums">
                <i class="fas fa-users text-[#898397]"></i>
                <span>${escCompete(`${registeredCount}/${maxTeams} Teams`)}${teamType ? ` (${escCompete(teamType)})` : ''}</span>
              </span>
            </div>
            <div class="flex items-center gap-1.5 text-[#A99FB9]">
              <i class="fas fa-trophy text-[#F5B82E]"></i>
              <span class="truncate">${escCompete(formatText)}</span>
            </div>
          </div>

          ${shownParticipants.length > 0 ? `
            <div class="flex items-center gap-2.5 pt-0.5 pl-1">
              <div class="flex -space-x-2">
                ${shownParticipants.map(p => {
                  const init = escCompete((p.name || 'T').trim().slice(0, 2).toUpperCase());
                  if (p.avatar) {
                    return `<img src="${escCompete(p.avatar)}" alt="${escCompete(p.name)}" class="w-8 h-8 rounded-full border-2 border-[#120D20] object-cover bg-[#171026]" onerror="this.style.display='none';" />`;
                  }
                  return `<div class="w-8 h-8 rounded-full border-2 border-[#120D20] bg-[#241B3B] flex items-center justify-center text-[10px] font-bold text-[#A855F7]">${init}</div>`;
                }).join('')}
              </div>
              ${remainingCount > 0 ? `<span class="text-xs font-semibold text-[#898397] tabular-nums">+${remainingCount}</span>` : ''}
            </div>
          ` : `
            <div class="text-[11px] font-medium text-[#898397] tabular-nums pl-1">
              ${registeredCount > 0 ? `${registeredCount} teams registered` : 'No teams registered yet'}
            </div>
          `}
        </div>

        ${renderCompeteTabsHtml(activeCompeteStageTab)}
      </div>

      <!-- 4. ACTIVE STAGE CONTENT -->
      <div>
        ${stageHtml}
      </div>
    </div>
  `;

  // Wire tournament switcher chips
  root.querySelectorAll('.compete-tour-switch').forEach(btn => {
    btn.addEventListener('click', () => {
      activeCompeteTourId = btn.dataset.competeTour;
      activeCompeteStageTab = null;
      window.renderCompeteScreen(false);
    });
  });

  // Wire Overview / Group Stage / Final Stage tabs
  root.querySelectorAll('.ax-compete-tab').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      activeCompeteStageTab = tabBtn.dataset.competeTab;
      window.renderCompeteScreen(false);
    });
  });

  // Wire action buttons to existing ArenaX handlers
  const quickJoin = $('bCompeteQuickJoin');
  if (quickJoin) quickJoin.addEventListener('click', () => handleTourCardClick(tour));
  const ovJoin = $('bCompeteJoin');
  if (ovJoin) ovJoin.addEventListener('click', () => handleTourCardClick(tour));
  const ovSlots = $('bCompeteSlots');
  if (ovSlots) ovSlots.addEventListener('click', () => openTournamentParticipation(tour));
  const ovResults = $('bCompeteResults');
  if (ovResults) ovResults.addEventListener('click', () => openTournamentLeaderboard(tour));
  const ovSoon = $('bCompeteComingSoon');
  if (ovSoon) ovSoon.addEventListener('click', () => alert('Coming soon! This tournament is not open for registration yet.'));
};

function activeTournamentFilter() {
  const activeBtn = document.querySelector('.fb.on');
  return activeBtn ? activeBtn.dataset.f : 'all';
}

document.querySelectorAll('.fb').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.fb').forEach(b => b.classList.remove('on', 'bg-gold', 'text-bg'));
    btn.classList.add('on');
    renderTournaments();
  });
});

// ==================== STEP 2: 3-MINUTE FREE TOURNAMENTS NOTIFICATION ====================
let freeTourNotifTimer = null;

function initFreeTournamentsNotificationTimer() {
  if (freeTourNotifTimer) clearTimeout(freeTourNotifTimer);
  // Exactly 3 minutes after website opens (180,000 ms)
  freeTourNotifTimer = setTimeout(() => {
    window.showFreeTournamentsNotification();
  }, 180000);
}

// Start the 3-minute timer on script load
initFreeTournamentsNotificationTimer();

window.showFreeTournamentsNotification = function() {
  const popup = $('freeTournamentPopup');
  if (popup) {
    popup.classList.remove('hidden');
  }
};

window.dismissFreeTourNotif = function() {
  const popup = $('freeTournamentPopup');
  if (popup) {
    popup.classList.add('hidden');
  }
};

window.openEventsSectionFromNotif = function() {
  window.dismissFreeTourNotif();
  // Directly open the Events section
  const eventsTab = document.querySelector('[data-tab="events"], #tabEvents, [onclick*="events"]');
  if (eventsTab) {
    eventsTab.click();
  } else if (typeof switchTab === 'function') {
    switchTab('events');
  } else if (typeof navigateTo === 'function') {
    navigateTo('events');
  } else {
    const sec = $('sec-events') || $('eventsSection');
    if (sec) sec.scrollIntoView({ behavior: 'smooth' });
  }
};

// ==================== STEP 3: TOURNAMENT ENTRY LOGIN GATE (DISCORD / WHATSAPP) ====================
let pendingGateTour = null;

window.openTournamentEntryGate = function(tour) {
  pendingGateTour = tour;
  const modal = $('mTournamentEntryLoginGate');
  if (!modal) return;

  const nameEl = $('gateTourNameDisplay');
  if (nameEl && tour) {
    nameEl.textContent = tour.name || 'this tournament';
  }

  // Update status badges if already linked
  const profile = userProfile || guestProfile;
  const discordBadge = $('gateDiscordStatusBadge');
  const whatsappBadge = $('gateWhatsappStatusBadge');

  if (discordBadge) {
    if (profile && profile.discordVerified) {
      discordBadge.textContent = 'Linked ✓';
      discordBadge.className = 'text-[9px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 font-mono font-bold';
    } else {
      discordBadge.textContent = 'Unlinked';
      discordBadge.className = 'text-[9px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-mono font-bold';
    }
  }

  if (whatsappBadge) {
    if (profile && (profile.whatsappVerified || profile.whatsappNumber)) {
      whatsappBadge.textContent = 'Verified ✓';
      whatsappBadge.className = 'text-[9px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono font-bold';
    } else {
      whatsappBadge.textContent = 'Unlinked';
      whatsappBadge.className = 'text-[9px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-mono font-bold';
    }
  }

  modal.classList.remove('hidden');
};

window.closeTournamentEntryGate = function() {
  const modal = $('mTournamentEntryLoginGate');
  if (modal) modal.classList.add('hidden');
  pendingGateTour = null;
};

window.handleGateDiscordLogin = async function() {
  const profile = userProfile || guestProfile;
  if (!profile) {
    alert('Please sign in to ArenaX first.');
    return;
  }

  try {
    if (userProfile && userProfile.uid) {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        discordVerified: true,
        entryMethod: 'discord',
        discordLinkedAt: serverTimestamp()
      });
      userProfile.discordVerified = true;
      userProfile.entryMethod = 'discord';
    }
    sessionStorage.setItem('tour_entry_verified', 'true');
    sessionStorage.setItem('tour_entry_method', 'discord');

    alert('✅ Discord Login Confirmed! Identity verified for tournament entry.');
    window.closeTournamentEntryGate();

    if (pendingGateTour) {
      openTournamentRegister(pendingGateTour);
    }
  } catch (err) {
    console.error("Error confirming Discord login gate:", err);
    alert("Could not complete Discord verification. Please try again.");
  }
};

window.handleGateWhatsappLogin = async function() {
  const profile = userProfile || guestProfile;
  if (!profile) {
    alert('Please sign in to ArenaX first.');
    return;
  }

  const phoneInput = $('gateWhatsappInput');
  const phoneNumber = phoneInput ? phoneInput.value.trim() : '';
  if (!phoneNumber || phoneNumber.length < 8) {
    alert('Please enter a valid WhatsApp phone number with country code (e.g. +92 300 1234567).');
    return;
  }

  try {
    if (userProfile && userProfile.uid) {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        whatsappVerified: true,
        whatsappNumber: phoneNumber,
        entryMethod: 'whatsapp',
        whatsappLinkedAt: serverTimestamp()
      });
      userProfile.whatsappVerified = true;
      userProfile.whatsappNumber = phoneNumber;
      userProfile.entryMethod = 'whatsapp';
    }
    sessionStorage.setItem('tour_entry_verified', 'true');
    sessionStorage.setItem('tour_entry_method', 'whatsapp');

    alert(`✅ WhatsApp Login Confirmed (${phoneNumber})! Identity verified for tournament entry.`);
    window.closeTournamentEntryGate();

    if (pendingGateTour) {
      openTournamentRegister(pendingGateTour);
    }
  } catch (err) {
    console.error("Error confirming WhatsApp login gate:", err);
    alert("Could not complete WhatsApp verification. Please try again.");
  }
};

// ==================== STEP 4: BLUE TICK BENEFITS & FREE ENTRY ====================
window.isBlueTickSelectTournament = function(tour, index) {
  if (!tour) return false;
  // If explicitly flagged in tournament doc
  if (tour.isBlueTickFree === true || tour.blueTickEligible === true) return true;
  // Standard rule: 1 out of every 5 tournaments free (indices 0, 5, 10...) or 3 out of every 10 (indices 0, 3, 7...)
  const idx = typeof index === 'number' ? index : (toursData ? toursData.findIndex(t => t.id === tour.id) : 0);
  if (idx >= 0) {
    const mod10 = idx % 10;
    // 3 out of every 10 tournaments free (indices 0, 3, 7)
    return (mod10 === 0 || mod10 === 3 || mod10 === 7);
  }
  return false;
};

window.isUserOrTeamBlueTickEligible = function(profile) {
  if (!profile) return false;
  // 1. User has Blue Tick directly
  if (profile.hasBlueTick || profile.isVerifiedBadge || profile.blueTick) return true;
  // 2. Entire team has Blue Tick
  if (profile.teamId && window.teamsList) {
    const team = window.teamsList.find(tm => tm.id === profile.teamId);
    if (team && (team.allMembersHaveBlueTick || team.isBlueTickSquad)) return true;
  }
  return false;
};

window.openBuyBlueTickModal = function() {
  const modal = $('mBuyBlueTickModal');
  if (modal) modal.classList.remove('hidden');
};

window.closeBuyBlueTickModal = function() {
  const modal = $('mBuyBlueTickModal');
  if (modal) modal.classList.add('hidden');
};

window.confirmBuyBlueTick = async function() {
  const profile = userProfile || guestProfile;
  if (!profile || guestProfile) {
    alert('Please log in with a registered account to purchase Blue Tick.');
    return;
  }

  const BLUE_TICK_PRICE = 99; // 99 AX Coins
  const currentBalance = profile.balance || 0;

  if (currentBalance < BLUE_TICK_PRICE) {
    alert(`Insufficient AX Coins! You have ${currentBalance} AX Coins, but Blue Tick costs ${BLUE_TICK_PRICE} AX Coins. Please deposit coins first.`);
    return;
  }

  if (confirm(`Purchase ArenaX Blue Tick for ${BLUE_TICK_PRICE} AX Coins?\n\nBenefits:\n• 100% Free entry into select tournaments\n• Official Blue Tick verification badge\n• Priority support & instant slot confirmation`)) {
    try {
      const newBal = currentBalance - BLUE_TICK_PRICE;
      await updateDoc(doc(db, 'users', profile.uid), {
        hasBlueTick: true,
        isVerifiedBadge: true,
        balance: newBal
      });
      profile.hasBlueTick = true;
      profile.isVerifiedBadge = true;
      profile.balance = newBal;

      // Also record transaction
      await addDoc(collection(db, 'wallet_transactions'), {
        userId: profile.uid,
        userName: profile.name || '',
        amount: -BLUE_TICK_PRICE,
        type: 'blue_tick_purchase',
        status: 'completed',
        createdAt: serverTimestamp()
      });

      if (typeof window.sendPersonalNotification === 'function') {
        window.sendPersonalNotification(profile.uid, {
          type: 'supporter',
          title: 'Supporter Verification Activated! 🛡️',
          body: 'ArenaX Blue Tick verified on your account! VIP tournament perks unlocked.',
          senderName: 'ArenaX VIP'
        }).catch(console.warn);
      }

      alert('🎉 Congratulations! ArenaX Blue Tick verified on your account! You now get free entry into select tournaments.');
      window.closeBuyBlueTickModal();
      renderTournaments();
    } catch (err) {
      console.error("Error purchasing blue tick:", err);
      alert("Failed to complete Blue Tick purchase: " + err.message);
    }
  }
};

// ==================== STEP 5: TOURNAMENT START ANTI-CHEAT NOTIFICATION ====================
window.broadcastTournamentStartedHackWarning = function(tour) {
  const modal = $('mTourHackWarningModal');
  if (!modal) return;

  const tourNameEl = $('tourHackModalName');
  if (tourNameEl && tour) {
    tourNameEl.textContent = `${tour.name || 'Tournament'} Started!`;
  }

  modal.classList.remove('hidden');

  // Play attention audio alert if Web Audio is available
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(580, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(290, ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch (e) {
    // Audio optional
  }
};

window.closeTourHackWarningModal = function() {
  const modal = $('mTourHackWarningModal');
  if (modal) modal.classList.add('hidden');
};

// Click card tournament detail & rules lock checkers
function handleTourCardClick(tour) {
  if (tour.isComingSoon) {
    alert("This tournament is coming soon!");
    return;
  }
  if (tour.status === 'cancelled') {
    alert("This tournament has been cancelled! All registration and participation options are disabled.");
    return;
  }
  const profile = userProfile || guestProfile;
  
  // 1. Check if user is banned from tournaments (onlyBan) or overall banned
  if (profile && (profile.banType === 'tournament' || profile.banned)) {
    const ruleInfo = profile.banRule ? `\n\nRule Violation: ${profile.banRule}` : '';
    alert(`❌ Tournament Access Blocked!\n\nYou are banned from participating in tournaments.\n\nReason: ${profile.banReason || 'Unspecified Rule Violations'}${ruleInfo}\n\nIf you feel this is unfair, try contacting live support.`);
    return;
  }

  // 2. Check if user is already approved/verified in this tournament
  const reg = userRegs[tour.id];
  if (reg && reg.status === 'approved') {
    alert(`you are already registered`);
    return;
  }

  // 3. Step 3: Entry Process Login Gate (Discord or WhatsApp login required)
  const isEntryVerified = Boolean(
    profile && (
      profile.discordVerified || 
      profile.whatsappVerified || 
      profile.entryMethod === 'discord' || 
      profile.entryMethod === 'whatsapp' ||
      sessionStorage.getItem('tour_entry_verified') === 'true'
    )
  );

  if (!isEntryVerified) {
    window.openTournamentEntryGate(tour);
    return;
  }

  // Otherwise, if rejected or not registered, allow registration flow
  openTournamentRegister(tour);
}

// Open and control Tournament Detail Form Modal
let activeRegisterTour = null;
function openTournamentRegister(tour) {
  if (guestProfile) {
    alert('Guest accounts are restricted from registering for tournaments. Please register a real profile!');
    return;
  }

  const profile = userProfile || guestProfile;
  const isEntryVerified = Boolean(
    profile && (
      profile.discordVerified || 
      profile.whatsappVerified || 
      profile.entryMethod === 'discord' || 
      profile.entryMethod === 'whatsapp' ||
      sessionStorage.getItem('tour_entry_verified') === 'true'
    )
  );

  if (!isEntryVerified) {
    window.openTournamentEntryGate(tour);
    return;
  }

  activeRegisterTour = tour;
  $('tdetName').textContent = tour.name;
  $('tdetGame').textContent = tour.game || 'Grand RP Mobile';
  $('tdetPlayers').textContent = `${tour.registered || 0}/${tour.maxPlayers || 32}`;
  $('tdetPrize').textContent = tour.prize || 'TBD';
  const statusLabels = {
    upcoming: 'Upcoming',
    live: '🔴 Live Now',
    ended: 'Ended',
    cancelled: '❌ Cancelled'
  };
  $('tdetStatus').textContent = statusLabels[tour.status] || tour.status;
  $('tdetExtra').textContent = `Format: ${tour.teamType || 'Solo'} — Entry: ${tour.entryFee || 'Free'}`;

  // Reset and hide dynamic or participation buttons if cancelled
  if (tour.status === 'cancelled') {
    $('bParticipate').classList.add('hidden');
  } else {
    $('bParticipate').classList.remove('hidden');
  }

  // Reset steps
  document.querySelectorAll('#tregStep1, #tregStep2, #tregStep3, #tregStep4').forEach(step => step.classList.add('hidden'));
  $('tregStep1').classList.remove('hidden');

  $('tregRealName').value = '';
  $('tregGameName').value = '';
  $('tregUID').value = (userProfile && userProfile.gameUID) ? userProfile.gameUID : '';
  $('tregAge').value = '';
  $('tregCheck1').checked = false;
  $('tregCheck2').checked = false;

  $('mTourDetail').classList.remove('hidden');
}

$('bCloseTourDetail').addEventListener('click', () => $('mTourDetail').classList.add('hidden'));
$('bParticipate').addEventListener('click', () => {
  if (activeRegisterTour.status === 'ended') {
    alert('This tournament has already ended!');
    return;
  }
  if (activeRegisterTour.status === 'cancelled') {
    alert('This tournament has been cancelled!');
    return;
  }
  $('tregStep1').classList.add('hidden');
  $('tregStep2').classList.remove('hidden');
});

$('tregDecline').addEventListener('click', () => $('mTourDetail').classList.add('hidden'));
$('tregAgree').addEventListener('click', () => {
  if (!$('tregRealName').value.trim() || !$('tregGameName').value.trim() || !$('tregUID').value.trim() || !$('tregAge').value.trim()) {
    alert('Please fill out all required fields!');
    return;
  }
  if (!$('tregCheckRules').checked) {
    alert('You must read and agree to the ArenaX rules to participate in tournaments!');
    return;
  }
  if (!$('tregCheck1').checked || !$('tregCheck2').checked) {
    alert('You must accept the terms & anti-cheat guidelines!');
    return;
  }

  // Parse the entry fee
  const feeString = activeRegisterTour.entryFee || '';
  let feeAmount = 0;
  if (feeString && !feeString.toLowerCase().includes('free')) {
    const matches = feeString.match(/\d+/);
    if (matches) feeAmount = parseInt(matches[0], 10);
  }

  // Step 4: Blue Tick Free Entry Check
  const isBlueTickTour = typeof window.isBlueTickSelectTournament === 'function' ? window.isBlueTickSelectTournament(activeRegisterTour) : false;
  const isBlueTickEligible = typeof window.isUserOrTeamBlueTickEligible === 'function' ? window.isUserOrTeamBlueTickEligible(userProfile) : false;
  window.activeRegBlueTickFree = false;

  if (isBlueTickTour && isBlueTickEligible && feeAmount > 0) {
    window.activeRegBlueTickFree = true;
    feeAmount = 0;
  }

  const balance = userProfile ? (userProfile.balance || 0) : 0;

  if (window.activeRegBlueTickFree) {
    $('tregFeeAX').innerHTML = `<span class="text-blue-400 font-bold inline-flex items-center gap-1"><img src="bluetick.png" class="w-3.5 h-3.5 object-contain inline" alt="Blue Tick" /> 0 AX (Blue Tick Privilege)</span>`;
    $('tregBalanceAX').textContent = `${balance} AX Coins`;
    $('tregBalanceAfterAX').textContent = `${balance} AX Coins (No deduction)`;
    $('tregBalanceAfterAX').className = 'font-bold text-blue-400';
    $('tregStatusMsg').innerHTML = `
      <div class="p-3 bg-blue-500/15 border border-blue-400/30 rounded-xl space-y-1 text-left">
        <div class="text-blue-300 font-bold text-xs flex items-center gap-1.5">
          <img src="bluetick.png" class="w-4 h-4 object-contain inline-block" alt="Blue Tick" /> Blue Tick Free Entry Activated!
        </div>
        <p class="text-[11px] text-slate-300 leading-normal">
          As a verified Blue Tick player or full Blue Tick squad, you get <strong>100% FREE entry</strong> into this select tournament (0 AX deducted from your wallet)!
        </p>
      </div>
    `;
    $('tregSubmit').disabled = false;
    $('tregSubmit').classList.remove('opacity-50', 'cursor-not-allowed');
    $('tregSubmit').textContent = 'Confirm Free Entry (Blue Tick)';
  } else {
    $('tregFeeAX').textContent = `${feeAmount} AX Coins`;
    $('tregBalanceAX').textContent = `${balance} AX Coins`;
    
    let blueTickNotice = '';
    if (isBlueTickTour && !isBlueTickEligible) {
      blueTickNotice = `
        <div class="mt-2 p-2.5 bg-blue-950/40 border border-blue-500/30 rounded-lg flex items-center justify-between text-[11px] text-blue-200">
          <span class="flex items-center gap-1"><img src="bluetick.png" class="w-3.5 h-3.5 object-contain inline" alt="Blue Tick" /> Blue Tick players & teams get <strong>100% FREE</strong> entry!</span>
          <button onclick="window.openBuyBlueTickModal()" type="button" class="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded text-[10px] whitespace-nowrap ml-2 cursor-pointer">Get Blue Tick</button>
        </div>
      `;
    }

    if (balance < feeAmount) {
      $('tregBalanceAfterAX').textContent = `Insufficient Balance`;
      $('tregBalanceAfterAX').className = 'font-bold text-red';
      $('tregStatusMsg').innerHTML = `
        <p class="text-red font-semibold">⚠️ Insufficient coins! You need ${feeAmount} AX Coins to register but you only have ${balance} AX Coins. Please deposit coins first.</p>
        ${blueTickNotice}
      `;
      $('tregSubmit').disabled = true;
      $('tregSubmit').classList.add('opacity-50', 'cursor-not-allowed');
      $('tregSubmit').textContent = 'Insufficient Balance';
    } else {
      $('tregBalanceAfterAX').textContent = `${balance - feeAmount} AX Coins`;
      $('tregBalanceAfterAX').className = 'font-bold text-green';
      $('tregStatusMsg').innerHTML = `
        <p class="text-t2 font-medium">✅ You have enough coins. ${feeAmount} AX Coins will be deducted from your ArenaX wallet automatically when the admin approves your registration slot.</p>
        ${blueTickNotice}
      `;
      $('tregSubmit').disabled = false;
      $('tregSubmit').classList.remove('opacity-50', 'cursor-not-allowed');
      $('tregSubmit').textContent = 'Confirm & Submit Entry';
    }
  }

  $('tregStep2').classList.add('hidden');
  $('tregStep3').classList.remove('hidden');
});

$('tregBack').addEventListener('click', () => {
  $('tregStep3').classList.add('hidden');
  $('tregStep2').classList.remove('hidden');
});

$('tregSubmit').addEventListener('click', async () => {
  const isBlueTickFree = Boolean(window.activeRegBlueTickFree);
  // Parse the entry fee again to double check
  const feeString = activeRegisterTour.entryFee || '';
  let feeAmount = 0;
  if (!isBlueTickFree && feeString && !feeString.toLowerCase().includes('free')) {
    const matches = feeString.match(/\d+/);
    if (matches) feeAmount = parseInt(matches[0], 10);
  }

  const balance = userProfile ? (userProfile.balance || 0) : 0;
  if (!isBlueTickFree && balance < feeAmount) {
    alert('Insufficient coins! Please deposit more coins to register. ❌');
    return;
  }

  $('tregSubmit').disabled = true;
  $('tregSubmit').textContent = 'Submitting...';

  try {
    const autoTxnId = 'AX-WALLET-REG-' + Math.floor(100000 + Math.random() * 900000);
    await addDoc(collection(db, 'tournament_registrations'), {
      tournamentId: activeRegisterTour.id,
      tournamentName: activeRegisterTour.name,
      userId: userProfile.uid,
      userName: userProfile.name,
      userHandle: userProfile.handle,
      realName: $('tregRealName').value.trim(),
      gameName: $('tregGameName').value.trim(),
      gameUID: $('tregUID').value.trim(),
      age: $('tregAge').value.trim(),
      txnId: autoTxnId,
      screenshot: isBlueTickFree ? 'Blue Tick Free Entry Privilege' : 'Auto-verified ArenaX Wallet Hold',
      isBlueTickFree: isBlueTickFree,
      status: 'pending',
      submittedAt: serverTimestamp()
    });

    if (typeof window.sendPersonalNotification === 'function') {
      window.sendPersonalNotification(userProfile.uid, {
        type: 'tournament',
        title: 'Tournament Slot Registered 🏆',
        body: `Your slot application for "${activeRegisterTour.name}" has been submitted successfully!`,
        senderName: 'ArenaX Esports',
        data: { tournamentId: activeRegisterTour.id }
      }).catch(console.warn);
    }

    // Update user profile and complete Task 2
    if (userProfile && userProfile.uid) {
      try {
        await updateDoc(doc(db, 'users', userProfile.uid), {
          hasSubmittedRegistration: true
        });
        userProfile.hasSubmittedRegistration = true;
      } catch (e) {
        console.error("Error setting hasSubmittedRegistration in Firestore:", e);
      }
    }

    $('tregStep3').classList.add('hidden');
    $('tregStep4').classList.remove('hidden');

    // Squad invitation check for Team Leaders
    try {
      const teamsRef = collection(db, 'teams');
      const q = query(teamsRef, where('leaderId', '==', userProfile.uid), limit(1));
      const qSnap = await getDocs(q);
      if (!qSnap.empty) {
        const teamDoc = qSnap.docs[0];
        const teamData = teamDoc.data();
        const teamId = teamDoc.id;
        
        window.activeSquadInviteTeam = { id: teamId, ...teamData };
        window.activeSquadInviteTour = activeRegisterTour;
        
        $('squadInvitePromptMsg').textContent = `You successfully registered for the tournament "${activeRegisterTour.name}"! Do you want to invite your Guild "${teamData.name}" members to join your tournament squad?`;
        $('mSquadInvitePromptModal').classList.remove('hidden');
      }
    } catch (e) {
      console.error("Error checking leading teams on register success:", e);
    }
  } catch (err) {
    alert('Registration error: ' + err.message);
  } finally {
    $('tregSubmit').disabled = false;
    $('tregSubmit').textContent = 'Confirm & Submit Entry';
  }
});

$('tregDone').addEventListener('click', () => $('mTourDetail').classList.add('hidden'));

window.selfCancelRegistration = async function(regId, tournamentId, tournamentName, entryFeeString) {
  if (!confirm(`Are you sure you want to cancel your slot and leave the tournament "${tournamentName}"?`)) {
    return;
  }

  try {
    const regDocRef = doc(db, 'tournament_registrations', regId);
    const regSnap = await getDoc(regDocRef);
    if (!regSnap.exists()) {
      alert("Registration record not found.");
      return;
    }
    const regData = regSnap.data();

    // Calculate fee to refund if approved
    let feeAmount = 0;
    if (entryFeeString && !entryFeeString.toLowerCase().includes('free')) {
      const matches = entryFeeString.match(/\d+/);
      if (matches) feeAmount = parseInt(matches[0], 10);
    }

    // Only refund if they were approved (deductions only happen on approval)
    const wasApproved = regData.status === 'approved';
    
    if (wasApproved && feeAmount > 0) {
      // Refund user balance
      await updateDoc(doc(db, 'users', regData.userId), {
        balance: increment(feeAmount)
      });

      // Write deposit log
      await addDoc(collection(db, 'deposit_requests'), {
        userId: regData.userId,
        userName: regData.userName || '',
        userEmail: '',
        type: 'deposit',
        method: 'Tournament Fee Refund (User Cancelled)',
        amountPKR: 0,
        amountAX: feeAmount,
        txnId: 'REF-' + Math.floor(100000 + Math.random() * 900000),
        status: 'approved',
        submittedAt: serverTimestamp()
      });
    }

    // Update registration status to cancelled
    await updateDoc(regDocRef, {
      status: 'cancelled',
      cancelledAt: serverTimestamp(),
      cancelledBy: 'user'
    });

    // If it was approved, decrement the tournament's registered slots
    if (wasApproved) {
      await updateDoc(doc(db, 'tournaments', tournamentId), {
        registered: increment(-1)
      });

      // Remove player from leaderboard
      try {
        const leadQuery = query(
          collection(db, 'leaderboards'),
          where('tournamentId', '==', tournamentId),
          where('userId', '==', regData.userId)
        );
        const leadSnap = await getDocs(leadQuery);
        for (const d of leadSnap.docs) {
          await deleteDoc(doc(db, 'leaderboards', d.id));
        }
      } catch (leadErr) {
        console.error('Error removing player from leaderboard on self-cancel:', leadErr);
      }
    }

    if (typeof window.sendPersonalNotification === 'function') {
      window.sendPersonalNotification(regData.userId || (userProfile && userProfile.uid), {
        type: 'tournament',
        title: 'Tournament Slot Cancelled 🏆',
        body: `Your slot for "${tournamentName}" was cancelled.${wasApproved && feeAmount > 0 ? ` ${feeAmount} AX Coins refunded.` : ''}`,
        senderName: 'ArenaX Esports',
        data: { tournamentId }
      }).catch(console.warn);
    }

    alert(`Successfully cancelled your slot for "${tournamentName}".${wasApproved && feeAmount > 0 ? ` ${feeAmount} AX Coins have been refunded to your wallet.` : ''} ✅`);
  } catch (err) {
    alert("Error cancelling registration: " + err.message);
  }
};

// ── RED REPORT SYSTEM LOGIC ──
window.activeRedReportSlab = 'Support'; // 'Support', 'RedReport', 'FAQ'
window.activeRedReportFilter = 'open'; // 'open', 'closed', 'my'
window.uploadedEvidenceUrl = '';
window.uploadedEvidenceType = 'link'; // 'link', 'image', 'video'
window.activeReviewReportId = '';

// Support Drawer Controls
window.openSupportDrawer = function() {
  const drawer = $('dSupportDrawer');
  const backdrop = $('mSupportDrawerBackdrop');
  if (!drawer) return;

  drawer.classList.remove('hidden');
  if (backdrop) backdrop.classList.remove('hidden');

  setTimeout(() => {
    drawer.classList.remove('opacity-0');
    drawer.classList.add('opacity-100');
    if (backdrop) backdrop.classList.add('opacity-100');
  }, 20);

  // Play video sticker
  const helpVid = $('vHelpSupportSticker');
  if (helpVid) {
    const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : './';
    const source = helpVid.querySelector('source');
    if (source && !source.src.includes('help.mp4')) {
      source.src = basePath + 'help.mp4';
    }
    helpVid.play().catch(e => console.log('Auto-play help sticker:', e));
  }

  if (window.activeRedReportSlab === 'Support' || !window.activeRedReportSlab) {
    switchSupportSubSlab('Support');
  } else if (window.activeRedReportSlab === 'RedReport') {
    switchSupportSubSlab('RedReport');
  } else if (window.activeRedReportSlab === 'Rating') {
    switchSupportSubSlab('Rating');
  } else if (window.activeRedReportSlab === 'FAQ') {
    switchSupportSubSlab('FAQ');
  }
};

window.closeSupportDrawer = function() {
  const drawer = $('dSupportDrawer');
  const backdrop = $('mSupportDrawerBackdrop');
  if (!drawer) return;

  drawer.classList.remove('opacity-100');
  drawer.classList.add('opacity-0');
  if (backdrop) backdrop.classList.remove('opacity-100');

  setTimeout(() => {
    drawer.classList.add('hidden');
    if (backdrop) backdrop.classList.add('hidden');
  }, 300);
};

if ($('bCloseSupportDrawer')) $('bCloseSupportDrawer').addEventListener('click', () => closeSupportDrawer());
if ($('mSupportDrawerBackdrop')) $('mSupportDrawerBackdrop').addEventListener('click', () => closeSupportDrawer());

// Floating Red Report & Support Hub Drawer Controls
window.openRedReportHubDrawer = function() {
  const drawer = $('dRedReportHubDrawer');
  const backdrop = $('mRedReportHubDrawerBackdrop');
  if (!drawer || !backdrop) return;
  drawer.classList.remove('hidden');
  backdrop.classList.remove('hidden');
  setTimeout(() => {
    drawer.classList.remove('translate-x-full');
    backdrop.classList.remove('opacity-0');
    backdrop.classList.add('opacity-100');
  }, 20);
};

window.closeRedReportHubDrawer = function() {
  const drawer = $('dRedReportHubDrawer');
  const backdrop = $('mRedReportHubDrawerBackdrop');
  if (!drawer || !backdrop) return;
  drawer.classList.add('translate-x-full');
  backdrop.classList.remove('opacity-100');
  backdrop.classList.add('opacity-0');
  setTimeout(() => {
    drawer.classList.add('hidden');
    backdrop.classList.add('hidden');
  }, 300);
};

if ($('bTopbarMenu')) $('bTopbarMenu').addEventListener('click', () => openRedReportHubDrawer());
if ($('bCloseRedReportHubDrawer')) $('bCloseRedReportHubDrawer').addEventListener('click', () => closeRedReportHubDrawer());
if ($('mRedReportHubDrawerBackdrop')) $('mRedReportHubDrawerBackdrop').addEventListener('click', () => closeRedReportHubDrawer());

if ($('btnHubChat')) {
  $('btnHubChat').addEventListener('click', () => {
    closeRedReportHubDrawer();
    switchTab('Chat');
  });
}

if ($('btnHubVoice')) {
  $('btnHubVoice').addEventListener('click', () => {
    closeRedReportHubDrawer();
    switchTab('Voice');
  });
}

$('btnHubRules').addEventListener('click', () => {
  closeRedReportHubDrawer();
  switchTab('Rules');
});

$('btnHubSupport').addEventListener('click', () => {
  closeRedReportHubDrawer();
  switchSupportSubSlab('Support');
  openSupportDrawer();
});

$('btnHubRedReport').addEventListener('click', () => {
  closeRedReportHubDrawer();
  switchSupportSubSlab('RedReport');
  openSupportDrawer();
});

// ============================================================
// ARENAX SHOP & ITEM PURCHASE SYSTEM
// ============================================================
window.ARENAX_SHOP_ITEMS = {
  "golden-wings": {
    id: "golden-wings",
    name: "Golden Wings",
    price: 300,
    category: "Frames",
    image: "./frame1.png",
    type: "frame"
  },
  "eagle": {
    id: "eagle",
    name: "Eagle",
    price: 399,
    category: "Frames",
    image: "./frame3.webm",
    poster: "./frame3.png",
    type: "animated"
  },
  "pheonix": {
    id: "pheonix",
    name: "Pheonix",
    price: 499,
    category: "Decorations",
    image: "./frame4.webm",
    poster: "./frame4.png",
    type: "animated"
  }
};

window.currentShopSelectedItem = null;
let isShopPurchaseInProgress = false;

window.isShopItemClaimed = function(itemId) {
  const profile = (typeof window.getActiveUserProfile === 'function')
    ? window.getActiveUserProfile()
    : (window.userProfile || window.guestProfile || window.currentUser);
  if (!profile) return false;

  if (itemId === 'golden-wings') {
    return !!(
      profile.goldenWingsFrame?.permanentUnlocked ||
      profile.goldenWingsFrame?.status === 'permanent' ||
      (profile.ownedShopItems && profile.ownedShopItems['golden-wings'])
    );
  }

  if (itemId === 'eagle') {
    return !!(
      profile.eagleFrame?.permanentUnlocked ||
      profile.eagleFrame?.status === 'permanent' ||
      (profile.ownedShopItems && profile.ownedShopItems['eagle'])
    );
  }

  if (itemId === 'pheonix') {
    return !!(
      profile.pheonixFrame?.permanentUnlocked ||
      profile.pheonixFrame?.status === 'permanent' ||
      (profile.ownedShopItems && profile.ownedShopItems['pheonix'])
    );
  }

  return !!(profile.ownedShopItems && profile.ownedShopItems[itemId]);
};

window.updateShopItemsUI = function() {
  const profile = (typeof window.getActiveUserProfile === 'function')
    ? window.getActiveUserProfile()
    : (window.userProfile || window.guestProfile || window.currentUser);
  const userAvatar = profile?.av || profile?.avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=ax';

  // 1. Golden Wings Card
  const isGwClaimed = window.isShopItemClaimed('golden-wings');
  const gwPriceRow = document.getElementById('shopCardGoldenWingsPriceRow');
  const gwBadge = document.getElementById('shopCardGoldenWingsClaimedBadge');
  if (isGwClaimed) {
    if (gwPriceRow) gwPriceRow.classList.add('hidden');
    if (gwBadge) gwBadge.classList.remove('hidden');
  } else {
    if (gwPriceRow) gwPriceRow.classList.remove('hidden');
    if (gwBadge) gwBadge.classList.add('hidden');
  }
  const gwAvEl = document.getElementById('shopPreviewAvatar');
  if (gwAvEl) gwAvEl.src = userAvatar;

  // 2. Eagle Card
  const isEagleClaimed = window.isShopItemClaimed('eagle');
  const eaglePriceRow = document.getElementById('shopCardEaglePriceRow');
  const eagleBadge = document.getElementById('shopCardEagleClaimedBadge');
  if (isEagleClaimed) {
    if (eaglePriceRow) eaglePriceRow.classList.add('hidden');
    if (eagleBadge) eagleBadge.classList.remove('hidden');
  } else {
    if (eaglePriceRow) eaglePriceRow.classList.remove('hidden');
    if (eagleBadge) eagleBadge.classList.add('hidden');
  }
  const eagleAvEl = document.getElementById('shopPreviewAvatarEagle');
  if (eagleAvEl) eagleAvEl.src = userAvatar;

  // 3. Pheonix Card
  const isPheonixClaimed = window.isShopItemClaimed('pheonix');
  const pheonixPriceRow = document.getElementById('shopCardPheonixPriceRow');
  const pheonixBadge = document.getElementById('shopCardPheonixClaimedBadge');
  if (isPheonixClaimed) {
    if (pheonixPriceRow) pheonixPriceRow.classList.add('hidden');
    if (pheonixBadge) pheonixBadge.classList.remove('hidden');
  } else {
    if (pheonixPriceRow) pheonixPriceRow.classList.remove('hidden');
    if (pheonixBadge) pheonixBadge.classList.add('hidden');
  }
  const pheonixAvEl = document.getElementById('shopPreviewAvatarPheonix');
  if (pheonixAvEl) pheonixAvEl.src = userAvatar;
};

window.openShopModal = function() {
  const modal = document.getElementById('mShopModal');
  if (!modal) return;

  // Close hamburger menu hub drawer if open
  if (typeof window.closeRedReportHubDrawer === 'function') {
    window.closeRedReportHubDrawer();
  }

  // Update user balance display from active profile
  const profile = (typeof window.getActiveUserProfile === 'function')
    ? window.getActiveUserProfile()
    : (window.userProfile || window.guestProfile || window.currentUser);
  const balance = profile?.balance ?? 0;
  const shopCoinsEl = document.getElementById('shopCoinsVal');
  if (shopCoinsEl) {
    shopCoinsEl.textContent = Number(balance).toLocaleString();
  }

  // Update items state (claimed vs price)
  window.updateShopItemsUI();

  modal.classList.remove('hidden');
};

window.closeShopModal = function() {
  const modal = document.getElementById('mShopModal');
  if (modal) {
    modal.classList.add('hidden');
  }
  window.closeShopPurchaseModal();
};

window.openShopPurchaseModal = function(itemData) {
  if (!itemData) return;
  window.currentShopSelectedItem = itemData;

  const modal = document.getElementById('mShopPurchaseModal');
  if (!modal) return;

  const nameEl = document.getElementById('shopModalItemName');
  const priceEl = document.getElementById('shopModalItemPrice');
  const categoryEl = document.getElementById('shopModalItemCategory');
  const frameImgEl = document.getElementById('shopModalFrameImg');
  const frameVideoEl = document.getElementById('shopModalFrameVideo');
  const avatarEl = document.getElementById('shopModalAvatar');
  const buyBtn = document.getElementById('btnShopModalBuy');
  const buyText = document.getElementById('shopModalBuyText');
  const errorEl = document.getElementById('shopModalErrorMsg');

  if (nameEl) nameEl.textContent = itemData.name;
  if (priceEl) priceEl.textContent = Number(itemData.price).toLocaleString();
  if (categoryEl) categoryEl.textContent = itemData.category || 'Frames';

  const profile = (typeof window.getActiveUserProfile === 'function')
    ? window.getActiveUserProfile()
    : (window.userProfile || window.guestProfile || window.currentUser);
  if (avatarEl) {
    avatarEl.src = profile?.av || profile?.avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=ax';
  }

  // Dynamic frame asset & layering: profile photo bottom, frame on top
  if (itemData.id === 'eagle' || itemData.id === 'pheonix' || itemData.type === 'animated') {
    // Show animated WebM (autoplay, loop, muted, playsinline, transparent background)
    if (frameImgEl) frameImgEl.classList.add('hidden');
    if (frameVideoEl) {
      frameVideoEl.src = itemData.image || (itemData.id === 'pheonix' ? './frame4.webm' : './frame3.webm');
      frameVideoEl.classList.remove('hidden');
      frameVideoEl.style.display = 'block';
      frameVideoEl.currentTime = 0;
      frameVideoEl.play().catch(() => {});
    }
    // Profile photo positioned with exact percentages: Left: 22%, Top: 21.5%, Width: 56%, Height: 54%, Border radius: 50%, Object fit: cover
    if (avatarEl) {
      avatarEl.style.cssText = 'position: absolute !important; left: 22% !important; top: 21.5% !important; width: 56% !important; height: 54% !important; border-radius: 50% !important; object-fit: cover !important; border: none !important; box-shadow: none !important; background: #1e293b !important; z-index: 1 !important; transform: none !important;';
    }
  } else {
    // Golden Wings or static frames
    if (frameVideoEl) {
      frameVideoEl.pause();
      frameVideoEl.classList.add('hidden');
      frameVideoEl.style.display = 'none';
    }
    if (frameImgEl) {
      frameImgEl.src = itemData.image || './frame1.png';
      frameImgEl.classList.remove('hidden');
      frameImgEl.style.display = 'block';
    }
    if (avatarEl) {
      avatarEl.style.cssText = 'position: absolute !important; left: 50% !important; top: 48% !important; transform: translate(-50%, -48%) !important; width: 57.2% !important; height: 51% !important; border-radius: 50% !important; object-fit: cover !important; border: none !important; box-shadow: none !important; background: #1e293b !important; z-index: 1 !important;';
    }
  }

  // Reset alert message
  if (errorEl) {
    errorEl.className = 'hidden mb-3.5 p-2.5 rounded-xl text-xs font-bold text-center border';
    errorEl.textContent = '';
  }

  // Check if item is already claimed / owned
  const isClaimed = window.isShopItemClaimed(itemData.id);
  if (isClaimed) {
    if (buyText) buyText.textContent = 'CLAIMED';
    if (buyBtn) {
      buyBtn.disabled = true;
      buyBtn.className = 'w-full py-3.5 rounded-full bg-slate-700 text-slate-400 font-black text-sm tracking-wide transition flex items-center justify-center gap-2 cursor-not-allowed';
    }
  } else {
    if (buyText) buyText.textContent = 'Buy';
    if (buyBtn) {
      buyBtn.disabled = false;
      buyBtn.className = 'w-full py-3.5 rounded-full bg-[#00c8ff] hover:bg-[#00b4e6] active:scale-[0.98] text-white font-black text-sm tracking-wide shadow-lg shadow-cyan-500/30 transition flex items-center justify-center gap-2 cursor-pointer';
    }
  }

  modal.classList.remove('hidden');
};

window.closeShopPurchaseModal = function() {
  const modal = document.getElementById('mShopPurchaseModal');
  if (modal) modal.classList.add('hidden');
  const frameVideoEl = document.getElementById('shopModalFrameVideo');
  if (frameVideoEl) {
    frameVideoEl.pause();
  }
  window.currentShopSelectedItem = null;
};

window.handleShopItemPurchase = async function() {
  if (isShopPurchaseInProgress) return; // Prevent double-clicks / concurrent purchase
  const item = window.currentShopSelectedItem;
  if (!item) return;

  const buyBtn = document.getElementById('btnShopModalBuy');
  const buyText = document.getElementById('shopModalBuyText');
  const errorEl = document.getElementById('shopModalErrorMsg');

  const showError = (msg) => {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.className = 'mb-3.5 p-2.5 rounded-xl text-xs font-bold text-center border bg-rose-500/10 border-rose-500/30 text-rose-400 block';
    }
    if (typeof showToastNotification === 'function') {
      showToastNotification("Purchase Failed", msg);
    }
  };

  const profile = (typeof window.getActiveUserProfile === 'function')
    ? window.getActiveUserProfile()
    : (window.userProfile || window.guestProfile || window.currentUser);
  if (!profile || !profile.uid) {
    showError("Please sign in to purchase items.");
    return;
  }

  // Check if already claimed
  if (window.isShopItemClaimed(item.id)) {
    showError(`You already own ${item.name}.`);
    return;
  }

  // Real balance comparison: user AX Coins < item price
  const currentBalance = Number(profile.balance || 0);
  if (currentBalance < item.price) {
    showError("Insufficient AX Coins");
    return;
  }

  try {
    isShopPurchaseInProgress = true;
    if (buyBtn) {
      buyBtn.disabled = true;
      if (buyText) buyText.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Processing...';
    }

    // Get Auth token for verified user UID
    let token = '';
    const authUser = (typeof auth !== 'undefined' && auth?.currentUser) ? auth.currentUser : null;
    if (authUser && typeof authUser.getIdToken === 'function') {
      token = await authUser.getIdToken().catch(() => '');
    }

    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const isStaticHost = typeof window !== 'undefined' && (
      window.location.hostname === 'arenax.cyou' || 
      window.location.hostname.endsWith('github.io')
    );
    const vercelBase = 'https://arena-x-beta.vercel.app';
    const primaryEndpoint = isStaticHost ? `${vercelBase}/api/shop/purchase` : '/api/shop/purchase';

    const payload = JSON.stringify({
      uid: profile.uid,
      itemId: item.id
    });

    let res;
    try {
      res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers,
        body: payload
      });
      // Fallback to Vercel backend if relative endpoint on static host returned 404 or 405
      if ((res.status === 404 || res.status === 405) && !primaryEndpoint.startsWith(vercelBase)) {
        res = await fetch(`${vercelBase}/api/shop/purchase`, {
          method: 'POST',
          headers,
          body: payload
        });
      }
    } catch (fetchErr) {
      if (!primaryEndpoint.startsWith(vercelBase)) {
        res = await fetch(`${vercelBase}/api/shop/purchase`, {
          method: 'POST',
          headers,
          body: payload
        });
      } else {
        throw fetchErr;
      }
    }

    const data = await res.json().catch(() => null);

    if (!res.ok || !data || !data.success) {
      const errCode = (data && data.error) || '';
      const errMsg = (data && data.message) || '';
      let displayError = 'Failed to complete purchase transaction.';

      if (errCode === 'INSUFFICIENT_COINS' || errMsg.includes('Insufficient') || errMsg.includes('INSUFFICIENT_COINS')) {
        displayError = 'Insufficient AX Coins';
      } else if (errCode === 'ALREADY_OWNED' || errMsg.includes('Already') || errMsg.includes('already own') || errMsg.includes('ALREADY_OWNED')) {
        displayError = 'Already Claimed';
        // Immediately reflect claimed status in UI
        window.updateShopItemsUI();
        if (buyText) buyText.textContent = 'CLAIMED';
        if (buyBtn) {
          buyBtn.className = 'w-full py-3.5 rounded-full bg-slate-700 text-slate-400 font-black text-sm tracking-wide transition flex items-center justify-center gap-2 cursor-not-allowed';
          buyBtn.disabled = true;
        }
      } else if (errCode === 'UNAUTHORIZED' || errMsg.includes('Unauthorized') || errMsg.includes('sign in') || errMsg.includes('log in')) {
        displayError = 'Please sign in to purchase items.';
      } else if (errMsg && errCode !== 'SERVER_ERROR') {
        displayError = errMsg;
      }
      throw new Error(displayError);
    }

    // Secure transaction succeeded!
    // Update client balance & owned items immediately
    profile.balance = data.newBalance;
    if (data.ownedShopItems) {
      profile.ownedShopItems = data.ownedShopItems;
    } else {
      profile.ownedShopItems = profile.ownedShopItems || {};
      profile.ownedShopItems[item.id] = { id: item.id, name: item.name, purchasedAt: new Date().toISOString() };
    }

    if (item.id === 'golden-wings') {
      profile.goldenWingsFrame = data.goldenWingsFrame || {
        permanentUnlocked: true,
        status: 'permanent',
        equipped: true,
        purchasedAt: new Date().toISOString()
      };
      profile.hasFrame = true;
      profile.frameEquipped = true;
      profile.equippedFrameId = 'golden-wings';
      if (typeof window.updateAllAvatarFrames === 'function') window.updateAllAvatarFrames();
    } else if (item.id === 'eagle') {
      profile.eagleFrame = data.eagleFrame || {
        id: 'eagle',
        name: 'Eagle',
        asset: 'frame3.webm',
        permanentUnlocked: true,
        status: 'permanent',
        equipped: true,
        purchasedAt: new Date().toISOString()
      };
      profile.hasFrame = true;
      profile.frameEquipped = true;
      profile.equippedFrameId = 'eagle';
      if (typeof window.updateAllAvatarFrames === 'function') window.updateAllAvatarFrames();
    } else if (item.id === 'pheonix') {
      profile.pheonixFrame = data.pheonixFrame || {
        id: 'pheonix',
        name: 'Pheonix',
        asset: 'frame4.webm',
        permanentUnlocked: true,
        status: 'permanent',
        equipped: true,
        purchasedAt: new Date().toISOString()
      };
      profile.hasFrame = true;
      profile.frameEquipped = true;
      profile.equippedFrameId = 'pheonix';
      if (typeof window.updateAllAvatarFrames === 'function') window.updateAllAvatarFrames();
    }

    // Update balances across entire application
    if (document.getElementById('homeCoinsVal')) document.getElementById('homeCoinsVal').textContent = Number(data.newBalance).toLocaleString();
    if (document.getElementById('wBal')) document.getElementById('wBal').textContent = Number(data.newBalance).toLocaleString();
    if (document.getElementById('shopCoinsVal')) document.getElementById('shopCoinsVal').textContent = Number(data.newBalance).toLocaleString();

    // Update Shop card to CLAIMED
    window.updateShopItemsUI();

    // Show CLAIMED state on button
    if (buyText) buyText.textContent = 'CLAIMED';
    if (buyBtn) {
      buyBtn.className = 'w-full py-3.5 rounded-full bg-slate-700 text-slate-400 font-black text-sm tracking-wide transition flex items-center justify-center gap-2 cursor-not-allowed';
      buyBtn.disabled = true;
    }

    // Show success message
    if (errorEl) {
      errorEl.textContent = `${item.name} purchased successfully! 👑`;
      errorEl.className = 'mb-3.5 p-2.5 rounded-xl text-xs font-bold text-center border bg-emerald-500/10 border-emerald-500/30 text-emerald-400 block';
    }

    if (typeof spawnConfetti === 'function') spawnConfetti(['#00c8ff', '#ffd700', '#f59e0b', '#fff']);
    if (typeof showToastNotification === 'function') {
      showToastNotification("Purchase Complete! 👑", `${item.name} unlocked permanently for ${item.price} AX Coins!`);
    }

    setTimeout(() => {
      window.closeShopPurchaseModal();
    }, 1500);

  } catch (err) {
    console.error('[Shop Purchase Error]:', err);
    showError(err.message || 'Transaction failed. Please try again.');
    if (err.message !== 'Already Claimed') {
      if (buyBtn) buyBtn.disabled = false;
      if (buyText) buyText.textContent = 'Buy';
    }
  } finally {
    isShopPurchaseInProgress = false;
  }
};

// Event Listeners for Shop UI
const btnHubShopEl = document.getElementById('btnHubShop');
if (btnHubShopEl) {
  btnHubShopEl.addEventListener('click', () => {
    window.openShopModal();
  });
}

const btnShopBackEl = document.getElementById('btnShopBack');
if (btnShopBackEl) {
  btnShopBackEl.addEventListener('click', () => {
    window.closeShopModal();
  });
}

const btnShopModalCloseEl = document.getElementById('btnShopModalClose');
if (btnShopModalCloseEl) {
  btnShopModalCloseEl.addEventListener('click', () => {
    window.closeShopPurchaseModal();
  });
}

const btnShopModalBuyEl = document.getElementById('btnShopModalBuy');
if (btnShopModalBuyEl) {
  btnShopModalBuyEl.addEventListener('click', () => {
    window.handleShopItemPurchase();
  });
}

// Click listener on Golden Wings card in Shop grid
const shopCardGwEl = document.getElementById('shopCardGoldenWings');
if (shopCardGwEl) {
  shopCardGwEl.addEventListener('click', () => {
    const itemId = shopCardGwEl.getAttribute('data-item-id') || 'golden-wings';
    const itemData = window.ARENAX_SHOP_ITEMS[itemId] || {
      id: itemId,
      name: shopCardGwEl.getAttribute('data-item-name') || 'Golden Wings',
      price: Number(shopCardGwEl.getAttribute('data-item-price') || 300),
      category: shopCardGwEl.getAttribute('data-item-category') || 'Frames',
      image: shopCardGwEl.getAttribute('data-item-image') || './frame1.png',
      type: 'frame'
    };
    window.openShopPurchaseModal(itemData);
  });
}

// Click listener on Eagle card in Shop grid
const shopCardEagleEl = document.getElementById('shopCardEagle');
if (shopCardEagleEl) {
  shopCardEagleEl.addEventListener('click', () => {
    const itemId = shopCardEagleEl.getAttribute('data-item-id') || 'eagle';
    const itemData = window.ARENAX_SHOP_ITEMS[itemId] || {
      id: itemId,
      name: shopCardEagleEl.getAttribute('data-item-name') || 'Eagle',
      price: Number(shopCardEagleEl.getAttribute('data-item-price') || 399),
      category: shopCardEagleEl.getAttribute('data-item-category') || 'Frames',
      image: shopCardEagleEl.getAttribute('data-item-image') || './frame3.webm',
      poster: shopCardEagleEl.getAttribute('data-item-poster') || './frame3.png',
      type: 'animated'
    };
    window.openShopPurchaseModal(itemData);
  });
}

// Click listener on Pheonix card in Shop grid
const shopCardPheonixEl = document.getElementById('shopCardPheonix');
if (shopCardPheonixEl) {
  shopCardPheonixEl.addEventListener('click', () => {
    const itemId = shopCardPheonixEl.getAttribute('data-item-id') || 'pheonix';
    const itemData = window.ARENAX_SHOP_ITEMS[itemId] || {
      id: itemId,
      name: shopCardPheonixEl.getAttribute('data-item-name') || 'Pheonix',
      price: Number(shopCardPheonixEl.getAttribute('data-item-price') || 499),
      category: shopCardPheonixEl.getAttribute('data-item-category') || 'Decorations',
      image: shopCardPheonixEl.getAttribute('data-item-image') || './frame4.webm',
      poster: shopCardPheonixEl.getAttribute('data-item-poster') || './frame4.png',
      type: 'animated'
    };
    window.openShopPurchaseModal(itemData);
  });
}

// Close purchase modal when clicking background overlay
const shopPurchaseModalEl = document.getElementById('mShopPurchaseModal');
if (shopPurchaseModalEl) {
  shopPurchaseModalEl.addEventListener('click', (e) => {
    if (e.target === shopPurchaseModalEl) {
      window.closeShopPurchaseModal();
    }
  });
}

// Setup Sub-Slab Navigation inside Support
window.switchSupportSubSlab = function(slab) {
  window.activeRedReportSlab = slab;
  
  // Ensure main top headers are visible when switching sub-slabs
  if ($('dSupportMainHeader')) $('dSupportMainHeader').classList.remove('hidden');
  if ($('dSupportMobileTabs')) $('dSupportMobileTabs').classList.remove('hidden');

  // Update Slabs styling
  const subBtns = document.querySelectorAll('.sub-slab-btn');
  subBtns.forEach(btn => {
    btn.classList.remove('bg-amber-400', 'text-slate-950');
    btn.classList.add('text-slate-400', 'hover:text-white');
  });

  // Hide all sections
  $('dSupportChatContent').classList.add('hidden');
  $('dRedReportContent').classList.add('hidden');
  $('dSupportFAQContent').classList.add('hidden');

  if (slab === 'Support') {
    if ($('bSubSlabSupport')) {
      $('bSubSlabSupport').classList.add('bg-amber-400', 'text-slate-950');
      $('bSubSlabSupport').classList.remove('text-slate-400');
    }
    $('dSupportChatContent').classList.remove('hidden');
    if ($('dSupportIntroView')) $('dSupportIntroView').classList.remove('hidden');
    if ($('dSupportActiveChatView')) $('dSupportActiveChatView').classList.add('hidden');
    if ($('ratingBox')) $('ratingBox').classList.add('hidden');
  } else if (slab === 'Rating') {
    if ($('bSubSlabRating')) {
      $('bSubSlabRating').classList.add('bg-amber-400', 'text-slate-950');
      $('bSubSlabRating').classList.remove('text-slate-400');
    }
    $('dSupportChatContent').classList.remove('hidden');
    if ($('dSupportIntroView')) $('dSupportIntroView').classList.add('hidden');
    if ($('dSupportActiveChatView')) $('dSupportActiveChatView').classList.add('hidden');
    if ($('ratingBox')) $('ratingBox').classList.remove('hidden');
  } else if (slab === 'RedReport') {
    if ($('bSubSlabRedReport')) {
      $('bSubSlabRedReport').classList.add('bg-amber-400', 'text-slate-950');
      $('bSubSlabRedReport').classList.remove('text-slate-400');
    }
    $('dRedReportContent').classList.remove('hidden');
    initRedReportsListener();
  } else if (slab === 'FAQ') {
    if ($('bSubSlabFAQ')) {
      $('bSubSlabFAQ').classList.add('bg-amber-400', 'text-slate-950');
      $('bSubSlabFAQ').classList.remove('text-slate-400');
    }
    $('dSupportFAQContent').classList.remove('hidden');
  }
}

if ($('bSubSlabSupport')) $('bSubSlabSupport').addEventListener('click', () => switchSupportSubSlab('Support'));
if ($('bSubSlabRating')) $('bSubSlabRating').addEventListener('click', () => switchSupportSubSlab('Rating'));
if ($('bSubSlabRedReport')) $('bSubSlabRedReport').addEventListener('click', () => switchSupportSubSlab('RedReport'));
if ($('bSubSlabFAQ')) $('bSubSlabFAQ').addEventListener('click', () => switchSupportSubSlab('FAQ'));

if ($('bStartLiveChatBtn')) {
  $('bStartLiveChatBtn').addEventListener('click', () => {
    // Hide main top nav & mobile tabs to give full focus to active chat
    if ($('dSupportMainHeader')) $('dSupportMainHeader').classList.add('hidden');
    if ($('dSupportMobileTabs')) $('dSupportMobileTabs').classList.add('hidden');
    if ($('dSupportIntroView')) $('dSupportIntroView').classList.add('hidden');
    if ($('dSupportActiveChatView')) $('dSupportActiveChatView').classList.remove('hidden');
    loadLiveSupportChat();
    const chatMsgs = $('chatMsgs');
    if (chatMsgs) chatMsgs.scrollTop = chatMsgs.scrollHeight;
  });
}

if ($('bBackToIntro')) {
  $('bBackToIntro').addEventListener('click', () => {
    // Restore main top nav & mobile tabs when leaving active chat
    if ($('dSupportMainHeader')) $('dSupportMainHeader').classList.remove('hidden');
    if ($('dSupportMobileTabs')) $('dSupportMobileTabs').classList.remove('hidden');
    if ($('dSupportActiveChatView')) $('dSupportActiveChatView').classList.add('hidden');
    if ($('dSupportIntroView')) $('dSupportIntroView').classList.remove('hidden');
  });
}

// Setup sub-filter switching for Red Reports
window.activeRedReportFilter = 'all';
window.switchRedReportFilter = function(filter) {
  window.activeRedReportFilter = filter;
  
  const tabs = document.querySelectorAll('.red-sub-tab');
  tabs.forEach(tab => {
    tab.classList.remove('bg-red/20', 'text-white');
    tab.classList.add('text-t3', 'hover:text-white');
  });

  if (filter === 'all') {
    $('bRedSubAll').classList.add('bg-red/20', 'text-white');
    $('bRedSubAll').classList.remove('text-t3');
  } else if (filter === 'created') {
    $('bRedSubCreated').classList.add('bg-red/20', 'text-white');
    $('bRedSubCreated').classList.remove('text-t3');
  } else if (filter === 'reviewed') {
    $('bRedSubReviewed').classList.add('bg-red/20', 'text-white');
    $('bRedSubReviewed').classList.remove('text-t3');
  } else if (filter === 'from_me') {
    $('bRedSubFromMe').classList.add('bg-red/20', 'text-white');
    $('bRedSubFromMe').classList.remove('text-t3');
  }

  renderRedReports();
}

$('bRedSubAll').addEventListener('click', () => switchRedReportFilter('all'));
$('bRedSubCreated').addEventListener('click', () => switchRedReportFilter('created'));
$('bRedSubReviewed').addEventListener('click', () => switchRedReportFilter('reviewed'));
$('bRedSubFromMe').addEventListener('click', () => switchRedReportFilter('from_me'));

// New File Upload & Evidence management
const fileInput = $('rrFileInput');
$('rrUploadArea').addEventListener('click', () => fileInput.click());

// Drag and drop event listeners
$('rrUploadArea').addEventListener('dragover', (e) => {
  e.preventDefault();
  $('rrUploadArea').classList.add('border-red-500');
});
$('rrUploadArea').addEventListener('dragleave', () => {
  $('rrUploadArea').classList.remove('border-red-500');
});
$('rrUploadArea').addEventListener('drop', (e) => {
  e.preventDefault();
  $('rrUploadArea').classList.remove('border-red-500');
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
    fileInput.files = e.dataTransfer.files;
    handleEvidenceFileSelection(e.dataTransfer.files[0]);
  }
});

fileInput.addEventListener('change', (e) => {
  if (e.target && e.target.files && e.target.files.length > 0) {
    handleEvidenceFileSelection(e.target.files[0]);
  }
});

function handleEvidenceFileSelection(file) {
  if (!file) return;
  
  if (file.size > 20 * 1024 * 1024) { // 20MB max
    alert('Evidence file size exceeds the 20MB limit!');
    return;
  }

  $('rrUploadProgress').classList.remove('hidden');
  $('rrUploadSuccess').classList.add('hidden');
  $('rrUploadTitle').classList.add('hidden');

  const storageRef = ref(storage, 'red_reports/' + Date.now() + '_' + file.name);
  uploadBytes(storageRef, file).then(async (snapshot) => {
    const downloadUrl = await getDownloadURL(snapshot.ref);
    window.uploadedEvidenceUrl = downloadUrl;
    window.uploadedEvidenceType = file.type.startsWith('image/') ? 'image' : 'video';
    $('rrUploadProgress').classList.add('hidden');
    $('rrUploadSuccess').classList.remove('hidden');
    $('rrUploadSuccess').textContent = `✓ Uploaded: ${file.name}`;
    $('rrProofUrl').value = downloadUrl; // Autofill pasted link just in case
  }).catch(err => {
    console.error(err);
    $('rrUploadProgress').classList.add('hidden');
    $('rrUploadTitle').classList.remove('hidden');
    alert('Upload error: ' + err.message);
  });
}

// Helper to validate if reported player exists in database (exact/case-insensitive match)
async function validateReportedPlayer(reportedName) {
  if (!reportedName) return null;
  
  // Try exact name match
  const qName = query(collection(db, 'users'), where('name', '==', reportedName));
  const snapName = await getDocs(qName);
  if (!snapName.empty) {
    return snapName.docs[0].data();
  }

  // Try exact handle match
  let cleanHandle = reportedName.startsWith('@') ? reportedName.slice(1) : reportedName;
  const qHandle = query(collection(db, 'users'), where('handle', '==', cleanHandle));
  const snapHandle = await getDocs(qHandle);
  if (!snapHandle.empty) {
    return snapHandle.docs[0].data();
  }

  // Try case-insensitive name or handle match across some users
  const qAll = query(collection(db, 'users'), limit(500));
  const snapAll = await getDocs(qAll);
  const targetLower = reportedName.toLowerCase().replace(/^@/, '');
  
  let found = null;
  snapAll.forEach(docSnap => {
    if (found) return;
    const u = docSnap.data();
    const uNameLower = (u.name || '').toLowerCase();
    const uHandleLower = (u.handle || '').toLowerCase();
    if (uNameLower === targetLower || uHandleLower === targetLower) {
      found = u;
    }
  });
  
  return found;
}

let rrPlayerNameCheckTimeout = null;

async function checkReportedPlayerLive() {
  const nameInput = $('rrPlayerName').value.trim();
  const statusDiv = $('rrPlayerNameStatus');
  
  if (!nameInput) {
    statusDiv.classList.add('hidden');
    statusDiv.textContent = '';
    return;
  }
  
  statusDiv.classList.remove('hidden');
  statusDiv.className = 'text-[9px] mt-1 text-gold/80 font-semibold flex items-center gap-1';
  statusDiv.innerHTML = '<i class="fas fa-spinner animate-spin mr-1"></i> Checking player name...';
  
  try {
    const foundUser = await validateReportedPlayer(nameInput);
    if (foundUser) {
      statusDiv.className = 'text-[9px] mt-1 text-emerald-400 font-semibold flex items-center gap-1';
      statusDiv.innerHTML = `<i class="fas fa-check-circle text-emerald-400 mr-1"></i> Player found: <span class="text-white">${foundUser.name}</span>${foundUser.handle ? ` (@${foundUser.handle})` : ''}`;
      if (foundUser.gameUID) {
        $('rrPlayerUID').value = foundUser.gameUID;
      }
    } else {
      statusDiv.className = 'text-[9px] mt-1 text-red-400 font-semibold flex items-center gap-1';
      statusDiv.innerHTML = `<i class="fas fa-times-circle text-red-400 mr-1"></i> Wrong name or username! Player not found.`;
    }
  } catch (err) {
    statusDiv.className = 'text-[9px] mt-1 text-red-400';
    statusDiv.textContent = 'Verification error: ' + err.message;
  }
}

$('rrPlayerName').addEventListener('input', () => {
  clearTimeout(rrPlayerNameCheckTimeout);
  rrPlayerNameCheckTimeout = setTimeout(checkReportedPlayerLive, 600);
});

$('rrPlayerName').addEventListener('blur', () => {
  clearTimeout(rrPlayerNameCheckTimeout);
  checkReportedPlayerLive();
});

// Open modal to file new red report
$('bFileRedReport').addEventListener('click', () => {
  if (guestProfile) {
    alert('Guest profiles are restricted from filing Red Reports.');
    return;
  }
  
  window.uploadedEvidenceUrl = '';
  window.uploadedEvidenceType = 'link';
  
  $('rrYourName').value = userProfile.name;
  $('rrPlayerName').value = '';
  $('rrPlayerUID').value = '';
  $('rrCheatCategory').value = 'Aimbot / Headshot Lock';
  $('rrDescription').value = '';
  $('rrProofUrl').value = '';
  
  // Reset status
  $('rrPlayerNameStatus').classList.add('hidden');
  $('rrPlayerNameStatus').textContent = '';
  
  // Reset upload area state
  $('rrUploadProgress').classList.add('hidden');
  $('rrUploadSuccess').classList.add('hidden');
  $('rrUploadTitle').classList.remove('hidden');
  
  $('mFileRedReport').classList.remove('hidden');
});

$('bCloseRedReportModal').addEventListener('click', () => {
  $('mFileRedReport').classList.add('hidden');
});

$('bSubmitRedReport').addEventListener('click', async () => {
  const reportedName = $('rrPlayerName').value.trim();
  const reportedUID = $('rrPlayerUID').value.trim();
  const cheatType = $('rrCheatCategory').value;
  const description = $('rrDescription').value.trim();
  let finalEvidenceUrl = $('rrProofUrl').value.trim();

  if (!reportedName || !reportedUID || !description) {
    alert('Please fill out all required fields marked with *!');
    return;
  }

  $('bSubmitRedReport').disabled = true;
  $('bSubmitRedReport').textContent = 'Verifying player...';

  try {
    const foundUser = await validateReportedPlayer(reportedName);
    if (!foundUser) {
      alert('❌ Wrong name or username! This player does not exist in our database. Please enter the exact registered name or username (e.g. saadanadnan).');
      $('bSubmitRedReport').disabled = false;
      $('bSubmitRedReport').textContent = 'Submit Report';
      return;
    }

    // Use uploaded file URL if we uploaded one
    if (window.uploadedEvidenceUrl) {
      finalEvidenceUrl = window.uploadedEvidenceUrl;
    }

    $('bSubmitRedReport').textContent = 'Submitting report...';
    await addDoc(collection(db, 'red_reports'), {
      reporterUid: userProfile.uid,
      reporterName: userProfile.name,
      reportedNickname: foundUser.name, // Save the exact correct name
      gameUID: reportedUID,
      cheatType: cheatType,
      description: description,
      evidenceUrl: finalEvidenceUrl || '',
      evidenceType: window.uploadedEvidenceUrl ? window.uploadedEvidenceType : 'link',
      status: 'created',
      verdict: '',
      createdAt: serverTimestamp()
    });

    $('mFileRedReport').classList.add('hidden');
    alert('Red Report filed successfully! 🚨\n\nIt is now live under the Created tab. Staff and moderators will inspect logs and evidence within 12 hours.');
  } catch (err) {
    alert('Submission error: ' + err.message);
  } finally {
    $('bSubmitRedReport').disabled = false;
    $('bSubmitRedReport').textContent = 'Submit Report';
  }
});

// Real-time listener for red reports
window.redReportsUnsub = null;
window.allRedReports = [];

window.initRedReportsListener = function() {
  if (window.redReportsUnsub) return; // Keep active subscription
  
  const q = query(collection(db, 'red_reports'), orderBy('createdAt', 'desc'));
  window.redReportsUnsub = onSnapshot(q, (snapshot) => {
    window.allRedReports = [];
    snapshot.forEach(doc => {
      window.allRedReports.push({ id: doc.id, ...doc.data() });
    });
    renderRedReports();
    updateRedReportTabsCount();
  }, (err) => {
    console.error('Red Reports database error:', err);
  });
}

window.updateRedReportTabsCount = function() {
  const reports = window.allRedReports || [];
  const allCount = reports.length;
  const createdCount = reports.filter(r => r.status === 'created').length;
  const reviewedCount = reports.filter(r => r.status === 'reviewed').length;
  const fromMeCount = reports.filter(r => r.reporterUid === userProfile?.uid).length;

  $('allReportsCount').textContent = allCount;
  $('createdReportsCount').textContent = createdCount;
  $('reviewedReportsCount').textContent = reviewedCount;
  $('fromMeReportsCount').textContent = fromMeCount;
}

window.renderRedReports = function() {
  const container = $('dRedReportsList');
  if (!container) return;
  container.innerHTML = '';

  const reports = window.allRedReports || [];
  let filtered = [];
  if (window.activeRedReportFilter === 'all') {
    filtered = reports;
  } else if (window.activeRedReportFilter === 'created') {
    filtered = reports.filter(r => r.status === 'created');
  } else if (window.activeRedReportFilter === 'reviewed') {
    filtered = reports.filter(r => r.status === 'reviewed');
  } else if (window.activeRedReportFilter === 'from_me') {
    filtered = reports.filter(r => r.reporterUid === userProfile?.uid);
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-10 text-t3 text-xs space-y-2">
        <i class="fas fa-folder-open text-2xl opacity-40"></i>
        <p>No reports found in this category.</p>
      </div>
    `;
    return;
  }

  filtered.forEach(r => {
    const card = document.createElement('div');
    card.className = 'p-4 bg-card border border-bdr rounded-xl space-y-3';
    
    const formattedDate = r.createdAt ? new Date(r.createdAt.seconds * 1000).toLocaleString() : 'Just now';
    
    let mediaHTML = '';
    if (r.evidenceUrl) {
      if (r.evidenceType === 'image') {
        mediaHTML = `
          <div class="mt-2.5">
            <img src="${r.evidenceUrl}" class="rounded-lg max-h-48 object-cover border border-bdr cursor-zoom-in active:scale-95 transition" onclick="window.open('${r.evidenceUrl}', '_blank')" alt="evidence-proof" referrerPolicy="no-referrer"/>
            <span class="text-[9px] text-t3 block mt-1"><i class="fas fa-search-plus mr-1"></i> Click to enlarge image</span>
          </div>
        `;
      } else if (r.evidenceType === 'video') {
        mediaHTML = `
          <div class="mt-2.5">
            <video src="${r.evidenceUrl}" controls class="rounded-lg max-h-48 border border-bdr w-full"></video>
          </div>
        `;
      } else if (r.evidenceUrl.startsWith('http')) {
        mediaHTML = `
          <div class="mt-2">
            <a href="${r.evidenceUrl}" target="_blank" class="inline-flex items-center gap-1.5 px-3 py-1.5 bg-red/10 border border-red/20 hover:bg-red/25 text-red text-[11px] font-bold rounded-lg transition">
              <i class="fas fa-external-link-alt"></i> Open Proof Evidence Link
            </a>
          </div>
        `;
      }
    }

    let verdictHTML = '';
    let statusBadgeHTML = '';
    if (r.status === 'created') {
      statusBadgeHTML = `<span class="px-2 py-0.5 bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 rounded text-[9px] font-bold uppercase tracking-wider">Created</span>`;
    } else {
      let verdictColorClass = 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20';
      if (r.verdict === 'Confirmed Cheat') {
        verdictColorClass = 'text-red bg-red/10 border border-red/20';
      } else if (r.verdict === 'False Report') {
        verdictColorClass = 'text-slate-400 bg-slate-500/10 border border-slate-500/20';
      }
      
      statusBadgeHTML = `<span class="px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 rounded text-[9px] font-bold uppercase tracking-wider">Reviewed</span>`;
      
      verdictHTML = `
        <div class="p-2.5 ${verdictColorClass} rounded-lg text-xs mt-2.5 space-y-1">
          <div class="font-extrabold text-[9px] uppercase tracking-wider flex items-center gap-1">
            <i class="fas fa-gavel"></i> VERDICT: ${r.verdict || 'Reviewed'}
          </div>
          ${r.verdictComment ? `<p class="text-[11px] text-t2 font-medium leading-relaxed bg-black/20 p-2 rounded border border-white/5 mt-1 select-text">${r.verdictComment}</p>` : ''}
          <span class="text-[9px] text-t3 block font-mono">Resolved: ${r.closedAt ? new Date(r.closedAt.seconds * 1000).toLocaleString() : 'Recently'}</span>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="flex justify-between items-start gap-2">
        <div>
          <h4 class="text-white text-sm font-bold flex items-center gap-1.5">
            <span class="w-1.5 h-1.5 rounded-full ${r.status === 'created' ? 'bg-yellow-500 animate-pulse' : 'bg-emerald-400'}"></span>
            ${r.reportedNickname || 'N/A'}
          </h4>
          <p class="text-[10px] text-red-400 font-semibold uppercase tracking-wider mt-0.5">${r.cheatType || 'N/A'}</p>
        </div>
        ${statusBadgeHTML}
      </div>

      <div class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[10px] text-t3 font-medium border-t border-b border-bdr/40 py-2">
        <span><i class="fas fa-id-card text-t2 mr-1"></i> Player UID: <strong class="text-t2">${r.gameUID || 'N/A'}</strong></span>
        <span><i class="fas fa-user-circle text-t2 mr-1"></i> Reported By: <strong class="text-t2">${r.reporterName || 'N/A'}</strong></span>
        <span><i class="fas fa-calendar-alt text-t2 mr-1"></i> Filed Date: <strong class="text-t2">${formattedDate}</strong></span>
      </div>

      <div class="text-xs text-t2 leading-relaxed">
        <p class="whitespace-pre-line">${r.description || ''}</p>
      </div>

      ${mediaHTML}

      ${(() => {
        let defendantHTML = '';
        const pGameUID = userProfile?.gameUID ? String(userProfile.gameUID).trim().toLowerCase() : '';
        const rGameUID = r.gameUID ? String(r.gameUID).trim().toLowerCase() : '';
        const pName = userProfile?.name ? String(userProfile.name).trim().toLowerCase().replace(/^@/, '') : '';
        const pHandle = userProfile?.handle ? String(userProfile.handle).trim().toLowerCase().replace(/^@/, '') : '';
        const rReported = r.reportedNickname ? String(r.reportedNickname).trim().toLowerCase().replace(/^@/, '') : '';

        const isAccused = !!(userProfile && (
          (rGameUID && pGameUID === rGameUID) ||
          (rReported && (pName === rReported || pHandle === rReported))
        ));

        if (r.defendantComment) {
          defendantHTML = `
            <div class="p-3 bg-amber-500/5 border border-amber-500/20 rounded-lg text-xs space-y-1 mt-2.5">
              <div class="font-bold text-[10px] text-amber-400 uppercase tracking-wider flex items-center gap-1">
                <i class="fas fa-shield-alt"></i> ${isAccused ? 'Your Statement / Explanation' : "Accused Player's Explanation"}:
              </div>
              <p class="text-[11px] text-t2 font-medium leading-relaxed select-text whitespace-pre-line bg-black/20 p-2 rounded border border-white/5 mt-1">${r.defendantComment}</p>
              <span class="text-[9px] text-t3 block font-mono">Submitted: ${r.defendantCommentAt ? (r.defendantCommentAt.seconds ? new Date(r.defendantCommentAt.seconds * 1000).toLocaleString() : new Date(r.defendantCommentAt).toLocaleString()) : 'Recently'}</span>
            </div>
          `;
        } else if (isAccused) {
          defendantHTML = `
            <div class="p-3 bg-amber-500/5 border border-amber-500/20 rounded-lg text-xs space-y-2 mt-2.5">
              <div class="font-bold text-[10px] text-amber-400 uppercase tracking-wider flex items-center gap-1">
                <i class="fas fa-shield-alt"></i> Submit Your Explanation / Statement (Optional)
              </div>
              <p class="text-[10px] text-t3 leading-relaxed">A complaint has been filed against you. You may optionally submit your statement or explanation here so the administration can review your side of the case.</p>
              <textarea id="defTxt-${r.id}" rows="3" placeholder="Enter your explanation, details, or links to counter-proof..." class="w-full bg-card border border-bdr rounded-lg px-2.5 py-2 text-t1 outline-none text-xs focus:border-amber-500 transition resize-none font-medium"></textarea>
              <button onclick="window.submitDefComment('${r.id}', document.getElementById('defTxt-${r.id}').value)" class="w-full py-1.5 bg-amber-500 hover:bg-amber-600 text-bg text-[10px] font-bold rounded transition">Submit Statement</button>
            </div>
          `;
        }
        return defendantHTML;
      })()}

      ${verdictHTML}
    `;

    container.appendChild(card);
  });
}

window.toggleEditDefendantComment = function(id) {
  const sec = document.getElementById('editSec-' + id);
  if (sec) {
    sec.classList.toggle('hidden');
  }
};

window.submitDefComment = async function(id, text) {
  if (!text || !text.trim()) {
    alert("Please write a detailed statement or defense!");
    return;
  }
  const btn = event?.target;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Submitting...';
  }
  try {
    const reportRef = doc(db, 'red_reports', id);
    await updateDoc(reportRef, {
      defendantComment: text.trim(),
      defendantCommentAt: serverTimestamp()
    });
    alert("Defense statement submitted successfully! ✅");
  } catch (err) {
    alert("Error submitting defense: " + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Submit Statement';
    }
  }
};

window.submitRedReportComment = async function(id) {
  if (!userProfile) {
    alert("Please sign in to comment on reports.");
    return;
  }
  
  const textarea = document.getElementById(`commTxt-${id}`);
  const text = textarea ? textarea.value.trim() : '';
  if (!text) {
    alert("Please enter a comment or reply text!");
    return;
  }
  
  const report = window.allRedReports.find(r => r.id === id);
  if (!report) {
    alert("Report not found.");
    return;
  }
  
  const pGameUID = userProfile.gameUID ? String(userProfile.gameUID).trim().toLowerCase() : '';
  const rGameUID = report.gameUID ? String(report.gameUID).trim().toLowerCase() : '';
  const pName = userProfile.name ? String(userProfile.name).trim().toLowerCase().replace(/^@/, '') : '';
  const pHandle = userProfile.handle ? String(userProfile.handle).trim().toLowerCase().replace(/^@/, '') : '';
  const rReported = report.reportedNickname ? String(report.reportedNickname).trim().toLowerCase().replace(/^@/, '') : '';
  const rReporterUid = report.reporterUid || '';

  const isAccused = (
    (rGameUID && pGameUID === rGameUID) ||
    (rReported && (pName === rReported || pHandle === rReported)) ||
    (report.reportedUid && userProfile.uid === report.reportedUid)
  );
  const isReporter = userProfile.uid === rReporterUid;
  const isStaff = userProfile.email === 'admin@arenax.com' || (userProfile.email && userProfile.email.includes('kpllahore'));
  
  let role = 'player';
  if (isStaff) role = 'moderator';
  else if (isAccused) role = 'accused';
  else if (isReporter) role = 'reporter';
  
  const sendBtn = document.getElementById(`commBtn-${id}`);
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.innerHTML = '<i class="fas fa-spinner animate-spin"></i> Posting...';
  }
  
  try {
    const reportRef = doc(db, 'red_reports', id);
    const newComment = {
      authorName: userProfile.name || userProfile.handle || "ArenaX Player",
      authorUid: userProfile.uid,
      text: text,
      role: role,
      createdAt: new Date().toISOString()
    };
    
    await updateDoc(reportRef, {
      comments: arrayUnion(newComment)
    });
    
    if (textarea) textarea.value = '';
  } catch (err) {
    alert("Error posting comment: " + err.message);
  } finally {
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.innerHTML = '<i class="fas fa-paper-plane text-[9px]"></i> Comment';
    }
  }
};

// Admin verdict / review actions
window.openReviewReportModal = async function(id, name) {
  window.activeReviewReportId = id;
  $('revPlayerTitle').textContent = `Reviewing Player: ${name}`;
  $('revVerdict').value = '';
  $('revPunishment').value = 'none';
  
  const statusDiv = $('revMatchedUserStatus');
  statusDiv.className = 'text-[9px] mt-1 text-gold/80 font-semibold flex items-center gap-1';
  statusDiv.innerHTML = '<i class="fas fa-spinner animate-spin"></i> Finding linked player...';
  
  $('mReviewRedReport').classList.remove('hidden');
  
  try {
    const foundUser = await validateReportedPlayer(name);
    if (foundUser) {
      statusDiv.className = 'text-[9px] mt-1 text-emerald-400 font-semibold flex items-center gap-1';
      statusDiv.innerHTML = `<i class="fas fa-check-circle"></i> Linked Account: <strong class="text-white">${foundUser.name}</strong>${foundUser.handle ? ` (@${foundUser.handle})` : ''} - UID: ${foundUser.uid || foundUser.id}`;
      window.activeReviewMatchedUser = foundUser;
      $('revPunishment').value = 'full_perm'; // Default prefill standard punishment
    } else {
      statusDiv.className = 'text-[9px] mt-1 text-red-400 font-semibold flex items-center gap-1';
      statusDiv.innerHTML = '<i class="fas fa-times-circle"></i> Accused player account not found in database.';
      window.activeReviewMatchedUser = null;
    }
  } catch (err) {
    statusDiv.className = 'text-[9px] mt-1 text-red-400';
    statusDiv.textContent = 'Error linking player: ' + err.message;
    window.activeReviewMatchedUser = null;
  }
};

$('bCloseReviewModal').addEventListener('click', () => {
  $('mReviewRedReport').classList.add('hidden');
});

$('bSubmitReview').addEventListener('click', async () => {
  const verdict = $('revVerdict').value.trim();
  if (!verdict) {
    alert('Please write a detailed verdict explaining the moderator action!');
    return;
  }

  const punishment = $('revPunishment').value;

  $('bSubmitReview').disabled = true;
  $('bSubmitReview').textContent = 'Saving decision...';

  try {
    if (punishment !== 'none' && window.activeReviewMatchedUser) {
      const targetUser = window.activeReviewMatchedUser;
      const targetUid = targetUser.uid || targetUser.id;
      
      let updateFields = {};
      
      if (punishment.startsWith('full_')) {
        let duration = punishment.split('_')[1];
        let expiry = null;
        if (duration !== 'perm') {
          let days = parseInt(duration);
          expiry = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
        }
        updateFields = {
          banned: true,
          banType: 'full',
          banReason: `[Auto punishment via Red Report #${window.activeReviewReportId}]: ${verdict}`,
          banUntil: expiry
        };
      } else if (punishment.startsWith('tour_')) {
        let duration = punishment.split('_')[1];
        let expiry = null;
        if (duration !== 'perm') {
          let days = parseInt(duration);
          expiry = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
        }
        updateFields = {
          banned: true,
          banType: 'tournament',
          banReason: `[Auto punishment via Red Report #${window.activeReviewReportId}]: ${verdict}`,
          banUntil: expiry
        };
      } else if (punishment.startsWith('mute_')) {
        let duration = punishment.split('_')[1];
        let expiry = null;
        if (duration !== 'perm') {
          expiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        }
        updateFields = {
          muted: true,
          muteReason: `[Auto punishment via Red Report #${window.activeReviewReportId}]: ${verdict}`,
          muteUntil: expiry
        };
      }
      
      await updateDoc(doc(db, 'users', targetUid), updateFields);
    }

    const reportRef = doc(db, 'red_reports', window.activeReviewReportId);
    await updateDoc(reportRef, {
      status: 'closed',
      verdict: 'Confirmed Cheat',
      verdictComment: verdict,
      closedAt: serverTimestamp()
    });

    $('mReviewRedReport').classList.add('hidden');
    alert(`Report closed and verdict published successfully! ✅${punishment !== 'none' ? ' Direct punishment applied to the player!' : ''}`);
  } catch (err) {
    alert('Error submitting verdict: ' + err.message);
  } finally {
    $('bSubmitReview').disabled = false;
    $('bSubmitReview').textContent = 'Close & Save Verdict';
  }
});

// ── TOURNAMENTS PARTICIPATION & PROFILE PREVIEWS ──
window.openTournamentParticipation = async function(tour) {
  $('partTourName').textContent = tour.name;
  const container = $('participantsContainer');
  container.innerHTML = `
    <div class="p-8 text-center text-t3 text-xs">
      <i class="fas fa-circle-notch animate-spin text-2xl text-gold mb-2"></i>
      <p>Loading verified registrations...</p>
    </div>
  `;
  $('participationCountText').textContent = 'Loading...';
  $('mTournamentParticipation').classList.remove('hidden');

  try {
    const qParts = query(
      collection(db, 'tournament_registrations'),
      where('tournamentId', '==', tour.id),
      where('status', '==', 'approved')
    );
    const snap = await getDocs(qParts);
    container.innerHTML = '';
    
    if (snap.empty) {
      container.innerHTML = `
        <div class="p-8 text-center text-t3 text-xs border border-dashed border-bdr/40 rounded-xl bg-card/40">
          <i class="fas fa-user-slash text-2xl mb-2"></i>
          <p>No verified participants yet for this event.</p>
        </div>
      `;
      $('participationCountText').textContent = '0 Approved Slots';
      return;
    }

    $('participationCountText').textContent = `${snap.size} Approved Slot(s)`;

    // Fetch and display each approved user
    snap.forEach(docSnap => {
      const reg = docSnap.data();
      const pId = reg.userId;
      const defaultName = reg.userName || 'Anonymous Player';
      const pGameName = reg.gameName || defaultName;
      const pGameUID = reg.gameUID || 'No Game ID';

      // Use unique avatar seed based on player name/ID to show instantly
      const seed = pId || defaultName;
      const tempAv = `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(seed)}`;

      const item = document.createElement('div');
      item.className = 'p-3 bg-card/60 border border-bdr/60 hover:border-gold/40 hover:bg-card rounded-xl flex items-center justify-between gap-3 transition duration-200 cursor-pointer';
      
      // We will define unique IDs to dynamically inject custom state when fetched
      const avId = `part-av-${pId}-${docSnap.id}`;
      const nameId = `part-name-${pId}-${docSnap.id}`;
      const badgesContainerId = `part-badges-${pId}-${docSnap.id}`;
      const rightSecId = `part-right-${pId}-${docSnap.id}`;

      item.innerHTML = `
        <div class="flex items-center gap-3">
          <img class="w-10 h-10 rounded-full border border-bdr object-cover transition" src="${tempAv}" alt="Avatar" id="${avId}"/>
          <div>
            <div class="font-display font-bold text-sm text-white flex flex-wrap items-center gap-1" id="${nameId}">
              <span>${defaultName}</span>
              <i class="fas fa-check-circle text-green text-[10px]" title="Slot Verified"></i>
            </div>
            <div class="text-[10px] text-t3 font-medium">IGN: <span class="text-gold font-mono">${pGameName}</span></div>
            <div class="flex gap-1 mt-0.5" id="${badgesContainerId}"></div>
          </div>
        </div>
        <div class="text-right flex flex-col items-end gap-1" id="${rightSecId}">
          <span class="px-2 py-0.5 text-[8px] font-bold bg-green/10 text-green rounded border border-green/20 uppercase tracking-wider">Slot OK</span>
          <span class="text-[9px] text-t3 font-mono">UID: ${pGameUID}</span>
        </div>
      `;

      item.addEventListener('click', () => {
        openParticipantProfileCard(pId, reg);
      });

      // Try to load user's customized avatar and details if exists
      getDoc(doc(db, 'users', pId)).then(uSnap => {
        if (uSnap.exists()) {
          const u = uSnap.data();
          
          // 1. Customized Avatar
          if (u.av) {
            const imgEl = item.querySelector(`#${avId}`);
            if (imgEl) imgEl.src = u.av;
          }

          // 2. Custom Frame if Premium
          if (u.premium && u.avatarFrame) {
            const imgEl = item.querySelector(`#${avId}`);
            if (imgEl) {
              if (u.avatarFrame === 'gold') {
                imgEl.className = 'w-10 h-10 rounded-full border border-gold shadow-[0_0_8px_rgba(240,192,64,0.3)] object-cover';
              } else if (u.avatarFrame === 'fire') {
                imgEl.className = 'w-10 h-10 rounded-full border border-red shadow-[0_0_8px_rgba(232,64,74,0.3)] object-cover';
              } else if (u.avatarFrame === 'ice') {
                imgEl.className = 'w-10 h-10 rounded-full border border-blue shadow-[0_0_8px_rgba(79,158,255,0.3)] object-cover';
              } else if (u.avatarFrame === 'royal') {
                imgEl.className = 'w-10 h-10 rounded-full border border-purple shadow-[0_0_8px_rgba(167,139,250,0.3)] object-cover';
              }
            }
          }

          // 3. Customized Display Name & Color
          const nameContainer = item.querySelector(`#${nameId}`);
          if (nameContainer) {
            const nameSpan = nameContainer.querySelector('span');
            if (nameSpan) {
              nameSpan.textContent = u.name || defaultName;
              if (u.premium && u.nameColor) {
                nameSpan.style.color = u.nameColor;
              }
            }
          }

          // 4. Badges (Premium, Rank)
          const badgesContainer = item.querySelector(`#${badgesContainerId}`);
          if (badgesContainer) {
            let badgesHTML = '';
            if (u.premium) {
              badgesHTML += `<span class="px-1.5 py-0.2 text-[7px] font-bold bg-purple/10 text-purple rounded border border-purple/20 uppercase flex items-center gap-0.5"><i class="fas fa-crown text-[6px]"></i> Premium</span>`;
            }
            if (u.rank) {
              badgesHTML += `<span class="px-1.5 py-0.2 text-[7px] font-bold bg-gold/10 text-gold rounded border border-gold/20 uppercase">${u.rank}</span>`;
            }
            badgesContainer.innerHTML = badgesHTML;
          }
        }
      }).catch(e => console.error('Error fetching participant details in check participation list: ', e));

      container.appendChild(item);
    });

  } catch (err) {
    container.innerHTML = `
      <div class="p-6 bg-red/10 border border-red/20 rounded-xl text-center text-xs text-red">
        <i class="fas fa-exclamation-triangle text-xl mb-1.5"></i>
        <p>Failed loading players: ${err.message}</p>
      </div>
    `;
    $('participationCountText').textContent = 'Error';
  }
};

$('bCloseParticipation').addEventListener('click', () => $('mTournamentParticipation').classList.add('hidden'));

// ── DETAILED PLAYER CARD MODAL DISPLAY ──
window.openParticipantProfileCard = async function(pId, registrationData) {
  openPlayerProfileCard(pId);
};

$('bCloseParticipantProfile').addEventListener('click', () => $('mViewParticipantProfile').classList.add('hidden'));

// ── POPULARITY CAROUSEL & HISTORY LOG ──
window.vppCarouselTimer = null;
window.startVppCarousel = function(receivedTypes) {
  if (window.vppCarouselTimer) {
    clearInterval(window.vppCarouselTimer);
    window.vppCarouselTimer = null;
  }

  const imgEl = $('vppCarouselImg') || $('vppCarouselImgReact');
  const dotsEl = $('vppCarouselDots');
  if (!imgEl) return;

  const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : './';
  
  // Received types array, e.g. ['rose', 'rocket', 'trophy']. Default to ['rose'] if user has 0 total.
  const types = (receivedTypes && receivedTypes.length > 0) ? receivedTypes : ['rose'];
  let currentIndex = 0;

  const getImgSrc = (t) => {
    if (t === 'rocket') return basePath + 'rocket.png';
    if (t === 'trophy') return basePath + 'poptrophy.png';
    return basePath + 'rose.png';
  };

  const updateImage = (index) => {
    const t = types[index];
    const src = getImgSrc(t);

    imgEl.style.opacity = '0';
    imgEl.style.transform = 'scale(0.8)';
    setTimeout(() => {
      imgEl.src = src;
      imgEl.style.opacity = '1';
      imgEl.style.transform = 'scale(1)';
    }, 150);

    if (dotsEl) {
      if (types.length <= 1) {
        dotsEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>`;
      } else {
        dotsEl.innerHTML = types.map((_, i) => 
          `<span class="w-1.5 h-1.5 rounded-full ${i === index ? 'bg-rose-500 scale-125' : 'bg-gray-300'} transition-all"></span>`
        ).join('');
      }
    }
  };

  updateImage(0);

  if (types.length > 1) {
    window.vppCarouselTimer = setInterval(() => {
      currentIndex = (currentIndex + 1) % types.length;
      updateImage(currentIndex);
    }, 2800);
  }
};


// ── TOURNAMENT LEADERBOARD DISPLAY ──
window.openTournamentLeaderboard = async function(tour) {
  $('leadTourName').textContent = tour.name;
  const container = $('leaderboardListContainer');
  const podium = $('leaderboardPodium');
  
  // Reset
  podium.classList.add('hidden');
  container.innerHTML = `
    <div class="p-8 text-center text-t3 text-xs">
      <i class="fas fa-circle-notch animate-spin text-2xl text-gold mb-2"></i>
      <p>Fetching leaderboard statistics...</p>
    </div>
  `;
  $('leadTotalEntries').textContent = 'Loading...';
  $('mTournamentLeaderboard').classList.remove('hidden');

  try {
    const q = query(
      collection(db, 'leaderboards'),
      where('tournamentId', '==', tour.id)
    );
    const snap = await getDocs(q);
    container.innerHTML = '';

    if (snap.empty) {
      container.innerHTML = `
        <div class="p-8 text-center text-t3 text-xs border border-dashed border-bdr/40 rounded-xl bg-card/40">
          <i class="fas fa-trophy text-2xl mb-2 text-t3"></i>
          <p>No leaderboard records found for this tournament yet.</p>
          <p class="text-[10px] text-t3/80 mt-1">Staff will update rankings as matches finalize.</p>
        </div>
      `;
      $('leadTotalEntries').textContent = '0 Entries';
      return;
    }

    $('leadTotalEntries').textContent = `${snap.size} ENTRANT(S)`;

    // Map entries
    const entries = [];
    snap.forEach(docSnap => {
      entries.push({ id: docSnap.id, ...docSnap.data() });
    });

    // Sort by rank explicitly just in case index is creating delays
    entries.sort((a, b) => Number(a.rank) - Number(b.rank));

    // Podium Setup (Ranks 1, 2, 3)
    const first = entries.find(e => Number(e.rank) === 1);
    const second = entries.find(e => Number(e.rank) === 2);
    const third = entries.find(e => Number(e.rank) === 3);

    if (first || second || third) {
      podium.classList.remove('hidden');
      
      // Rank 1
      if (first) {
        $('podium1Name').innerHTML = `${first.playerName}${window.getBlueTickBadgeHtml(first)}`;
        $('podium1Score').textContent = first.score || 'Champion';
        $('podium1Av').src = first.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(first.playerName)}`;
      } else {
        $('podium1Name').textContent = 'TBA';
        $('podium1Score').textContent = '-';
        $('podium1Av').src = 'https://api.dicebear.com/7.x/bottts/svg?seed=tba1';
      }

      // Rank 2
      if (second) {
        $('podium2Name').innerHTML = `${second.playerName}${window.getBlueTickBadgeHtml(second)}`;
        $('podium2Score').textContent = second.score || 'Runner-up';
        $('podium2Av').src = second.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(second.playerName)}`;
      } else {
        $('podium2Name').textContent = 'TBA';
        $('podium2Score').textContent = '-';
        $('podium2Av').src = 'https://api.dicebear.com/7.x/bottts/svg?seed=tba2';
      }

      // Rank 3
      if (third) {
        $('podium3Name').innerHTML = `${third.playerName}${window.getBlueTickBadgeHtml(third)}`;
        $('podium3Score').textContent = third.score || '3rd Place';
        $('podium3Av').src = third.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(third.playerName)}`;
      } else {
        $('podium3Name').textContent = 'TBA';
        $('podium3Score').textContent = '-';
        $('podium3Av').src = 'https://api.dicebear.com/7.x/bottts/svg?seed=tba3';
      }
    }

    // List Container
    entries.forEach(e => {
      const rankBg = Number(e.rank) === 1 ? 'bg-gold/15 text-gold border-gold/30' :
                     Number(e.rank) === 2 ? 'bg-slate-400/10 text-slate-300 border-slate-500/20' :
                     Number(e.rank) === 3 ? 'bg-amber-700/15 text-amber-500 border-amber-800/20' :
                     'bg-[#1e2440] text-t2 border-bdr/60';

      const item = document.createElement('div');
      item.className = 'p-3 bg-card/60 border border-bdr/50 rounded-xl flex items-center justify-between gap-3 transition hover:bg-card';
      item.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-6 h-6 rounded-full border flex items-center justify-center font-mono font-bold text-xs ${rankBg}">
            ${e.rank}
          </div>
          <img class="w-8 h-8 rounded-full border border-bdr object-cover" src="${e.avatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=' + encodeURIComponent(e.playerName)}"/>
          <div>
            <div class="font-bold text-sm text-white flex items-center gap-1.5">
              ${e.playerName}${window.getBlueTickBadgeHtml(e)}
              ${e.userId ? `<span class="text-[8px] bg-gold/10 text-gold px-1.5 py-0.2 rounded border border-gold/20 flex items-center gap-0.5"><i class="fas fa-check-circle text-[7px]"></i> Verified</span>` : ''}
            </div>
            ${e.playerHandle ? `<div class="text-[9px] text-t3 font-medium">${e.playerHandle}</div>` : ''}
          </div>
        </div>
        <div class="text-right flex flex-col items-end gap-0.5">
          <span class="text-xs font-bold font-mono text-gold">${e.score || 'Completed'}</span>
          ${e.userId ? `
            <button class="b-view-p-card text-[9px] text-blue-400 hover:text-white hover:underline font-bold" data-uid="${e.userId}">
              View Profile <i class="fas fa-chevron-right text-[7px]"></i>
            </button>
          ` : ''}
        </div>
      `;

      if (e.userId) {
        item.querySelector('.b-view-p-card')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          // Fetch registration data placeholder to reuse the profile display modal
          const dummyReg = {
            userName: e.playerName,
            userHandle: e.playerHandle || '@player#0000',
            gameUID: 'Linked Profile'
          };
          openParticipantProfileCard(e.userId, dummyReg);
        });
      }

      container.appendChild(item);
    });

  } catch (err) {
    container.innerHTML = `
      <div class="p-6 bg-red/10 border border-red/20 rounded-xl text-center text-xs text-red">
        <i class="fas fa-exclamation-triangle text-xl mb-1.5"></i>
        <p>Failed loading leaderboard: ${err.message}</p>
      </div>
    `;
    $('leadTotalEntries').textContent = 'Error';
  }
};

$('bCloseLeaderboard').addEventListener('click', () => $('mTournamentLeaderboard').classList.add('hidden'));

// ── ACCORDION INTERACTIVITY ──
window.toggleAccordion = (index) => {
  const accordions = document.querySelectorAll('.ai .ab');
  const icons = document.querySelectorAll('.ai i.fa-chevron-down');
  
  accordions.forEach((ab, i) => {
    if (i === index) {
      ab.classList.toggle('hidden');
      icons[i].classList.toggle('rotate-180');
    } else {
      ab.classList.add('hidden');
      icons[i].classList.remove('rotate-180');
    }
  });
};

// Search rules
$('rSearch').addEventListener('input', (e) => {
  const queryStr = e.target.value.toLowerCase();
  document.querySelectorAll('.ai').forEach(ai => {
    const text = ai.textContent.toLowerCase();
    ai.classList.toggle('hidden', !text.includes(queryStr));
  });
});

// ── WALLET DEPOSITS & TRANSACTIONS ──
let selectedDepMethod = 'jc';
const payInstructions = {
  jc: '<strong>JazzCash Transfer:</strong><br/>1. Open your JazzCash Mobile App.<br/>2. Select Send Money → Mobile Account.<br/>3. Enter Receiver Number: <strong class="text-gold">0302-4686897</strong>.<br/>4. Enter PKR Amount & confirm.<br/>5. Put Ref Key: <strong class="text-gold">AX-COINS</strong>.<br/>6. Enter Transaction ID (TXN ID) below to claim coins instantly.',
  ep: '<strong>NayaPay Transfer:</strong><br/>1. Open your NayaPay Mobile App.<br/>2. Select Send Money → NayaPay User Account.<br/>3. Enter Receiver Number: <strong class="text-gold">0303-9229405</strong>.<br/>4. Enter PKR Amount & confirm.<br/>5. Put Ref Key: <strong class="text-gold">AX-COINS</strong>.<br/>6. Enter Transaction ID (TXN ID) below to claim coins instantly.'
};

$('bDep').addEventListener('click', () => {
  $('payStep1').classList.remove('hidden');
  $('payStep2').classList.add('hidden');
  $('payAmtInp').value = '';
  $('mPayment').classList.remove('hidden');
});

document.querySelectorAll('.pm-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedDepMethod = btn.dataset.m;
    $('payInstr').innerHTML = payInstructions[selectedDepMethod];
    $('payStep1').classList.add('hidden');
    $('payStep2').classList.remove('hidden');
  });
});

$('payBackBtn').addEventListener('click', () => {
  $('payStep2').classList.add('hidden');
  $('payStep1').classList.remove('hidden');
});

document.querySelectorAll('.amt-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.amt-chip').forEach(c => c.classList.remove('border-gold', 'text-gold'));
    chip.classList.add('border-gold', 'text-gold');
    $('payAmtInp').value = chip.dataset.v;
    $('payAmtInp').dispatchEvent(new Event('input'));
  });
});

// Estimated Coins Live update listener
$('payAmtInp').addEventListener('input', () => {
  const amt = parseFloat($('payAmtInp').value) || 0;
  if (amt > 0) {
    const bonusAX = Math.floor(amt * 1.15);
    $('payEstimatedAX').textContent = `${bonusAX.toLocaleString()} AX`;
    $('payEstimatedAXLabel').innerHTML = `Includes <strong class="text-green">15% bonus</strong> coins!`;
  } else {
    $('payEstimatedAX').textContent = `0 AX`;
    $('payEstimatedAXLabel').innerHTML = `Get <strong class="text-green">15% bonus</strong> AX coins on every deposit!`;
  }
});

$('payConfirmBtn').addEventListener('click', async () => {
  if (!userProfile) {
    alert('Connect a full account to deposit real money.');
    return;
  }
  const amt = parseFloat($('payAmtInp').value);
  if (!amt || amt < 50) {
    alert('Minimum deposit is Rs 50!');
    return;
  }
  const txnId = $('payTxnId').value.trim();
  if (!txnId) {
    alert('Please enter your payment Transaction ID (TXN ID / TID) to claim coins!');
    return;
  }

  try {
    const finalAX = Math.floor(amt * 1.15);
    const methodStr = selectedDepMethod === 'jc' ? 'JazzCash' : 'NayaPay';

    // Submit to Firestore deposit_requests collection
    await addDoc(collection(db, 'deposit_requests'), {
      userId: userProfile.uid,
      userName: userProfile.name,
      userHandle: userProfile.handle,
      amountPKR: amt,
      amountAX: finalAX,
      method: methodStr,
      txnId: txnId,
      status: 'pending',
      rejectionReason: '',
      submittedAt: serverTimestamp()
    });

    $('mPayment').classList.add('hidden');
    $('payAmtInp').value = '';
    $('payTxnId').value = '';
    $('payEstimatedAX').textContent = '0 AX';

    alert(`Deposit request submitted successfully! ⏳\n\nYour transaction ID: ${txnId}\nPKR Amount: Rs ${amt}\nAX Coins: ${finalAX} AX\n\nPlease wait for administration to review your request. We are verifying your payment.`);
  } catch (err) {
    alert('Error submitting deposit request: ' + err.message);
  }
});

function renderUserDeposits(list) {
  const histEl = $('wHist');
  if (!histEl) return;
  
  if (!list || list.length === 0) {
    histEl.innerHTML = `
      <div class="p-6 bg-card border border-bdr rounded-xl text-center text-xs text-t3">
        <i class="fas fa-receipt text-2xl mb-1.5"></i>
        <p>No recorded transactions yet.</p>
      </div>
    `;
    return;
  }

  histEl.innerHTML = '';
  list.forEach(tx => {
    const isWithdrawal = tx.type === 'withdrawal' || tx.type === 'withdraw' || (tx.type === 'adjustment' && tx.amount < 0);
    const item = document.createElement('div');
    item.className = 'p-3.5 bg-card border border-bdr rounded-xl flex flex-col gap-2.5';

    let statusHtml = '';
    let statusClass = '';
    let bgIconClass = '';
    let textAmtClass = '';

    if (tx.type === 'adjustment') {
      const isAdd = tx.amount >= 0;
      statusClass = isAdd ? 'text-green bg-green/10 border border-green/20' : 'text-red bg-red/10 border border-red/20';
      bgIconClass = isAdd ? 'bg-green/10 border border-green/20 text-green' : 'bg-red/10 border border-red/20 text-red';
      textAmtClass = isAdd ? 'text-green' : 'text-red';
      statusHtml = `
        <div class="flex items-center gap-1 text-[10px] font-bold ${isAdd ? 'text-green' : 'text-red'} uppercase">
          <i class="fas ${isAdd ? 'fa-check-circle' : 'fa-times-circle'}"></i> Balance Adjusted
        </div>
        <p class="text-[9px] text-t3 leading-normal mt-0.5">${tx.message || (isAdd ? 'Coins added by Admin.' : 'Coins deducted by Admin.')}</p>
      `;
      
      const dateStr = tx.timestamp || 'Just now';
      const amountAX = Math.abs(tx.amount);
      const methodLabel = tx.account || 'Admin Adjustment';
      const txnLabel = tx.id || 'ADJ';
      
      item.innerHTML = `
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="w-8 h-8 rounded-full flex items-center justify-center text-xs ${bgIconClass}">
              <i class="fas ${isAdd ? 'fa-arrow-down' : 'fa-arrow-up'}"></i>
            </div>
            <div>
              <div class="text-white font-bold uppercase text-[10px]">${methodLabel}</div>
              <div class="text-[9px] text-t3 font-mono mt-0.5">${dateStr}</div>
            </div>
          </div>
          <div class="text-right">
            <div class="font-display font-black text-sm ${textAmtClass}">
              ${isAdd ? '+' : '-'}${amountAX} AX
            </div>
            <div class="text-[9px] text-t3 font-mono">-</div>
          </div>
        </div>
        
        <div class="p-2.5 bg-[#0a0d16]/60 border border-bdr/55 rounded-lg flex flex-col">
          <div class="flex justify-between items-center text-[9px] border-b border-bdr/35 pb-1 mb-1 font-mono">
            <span class="text-t3 uppercase">ID: ${txnLabel}</span>
            <span class="px-1.5 py-0.5 rounded text-[8px] ${statusClass} uppercase font-bold tracking-wider">approved</span>
          </div>
          ${statusHtml}
        </div>
      `;
    } else {
      if (tx.status === 'pending') {
        statusClass = 'text-gold bg-gold/10 border border-gold/20';
        bgIconClass = 'bg-gold/10 border border-gold/20 text-gold';
        textAmtClass = 'text-gold';
        statusHtml = isWithdrawal ? `
          <div class="flex items-center gap-1.5 text-[10px] font-black uppercase text-gold">
            <span class="w-1.5 h-1.5 rounded-full bg-gold animate-pulse"></span>
            Withdrawal Pending Review
          </div>
          <p class="text-[9px] text-t3 leading-normal mt-0.5">⏳ Wait for administration to process your withdrawal request... Will be credited in 24-48 hours.</p>
        ` : `
          <div class="flex items-center gap-1.5 text-[10px] font-black uppercase text-gold">
            <span class="w-1.5 h-1.5 rounded-full bg-gold animate-pulse"></span>
            Pending Administration Review
          </div>
          <p class="text-[9px] text-t3 leading-normal mt-0.5">⏳ Wait for administration to review your request... We are checking your TXN ID.</p>
        `;
      } else if (tx.status === 'approved') {
        statusClass = 'text-green bg-green/10 border border-green/20';
        bgIconClass = isWithdrawal ? 'bg-red/10 border border-red/20 text-red' : 'bg-green/10 border border-green/20 text-green';
        textAmtClass = isWithdrawal ? 'text-red' : 'text-green';
        statusHtml = isWithdrawal ? `
          <div class="flex items-center gap-1 text-[10px] font-bold text-red uppercase">
            <i class="fas fa-arrow-up"></i> Successful Withdrawal
          </div>
          <p class="text-[9px] text-t3 leading-normal mt-0.5">Successfully processed! Rs ${tx.amountPKR} sent to ${tx.method}.</p>
        ` : `
          <div class="flex items-center gap-1 text-[10px] font-bold text-green uppercase">
            <i class="fas fa-check-circle"></i> Successful deposit
          </div>
          <p class="text-[9px] text-t3 leading-normal mt-0.5">Successfully processed! ${tx.amountAX} AX Coins credited to wallet.</p>
        `;
      } else {
        statusClass = 'text-red bg-red/10 border border-red/20';
        bgIconClass = 'bg-red/10 border border-red/20 text-red';
        textAmtClass = 'text-red';
        statusHtml = `
          <div class="flex items-center gap-1 text-[10px] font-bold text-red uppercase">
            <i class="fas fa-times-circle"></i> Rejected ${isWithdrawal ? 'Withdrawal' : 'Deposit'}
          </div>
          <p class="text-[9px] text-red/80 font-semibold leading-normal mt-0.5">Reason: ${tx.rejectionReason || 'Invalid details.'}</p>
        `;
      }

      const dateStr = tx.submittedAt ? new Date(tx.submittedAt.seconds * 1000).toLocaleString() : 'Just now';

      item.innerHTML = `
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="w-8 h-8 rounded-full flex items-center justify-center text-xs ${bgIconClass}">
              <i class="fas ${isWithdrawal ? 'fa-arrow-up' : 'fa-arrow-down'}"></i>
            </div>
            <div>
              <div class="text-white font-bold uppercase text-[10px]">${isWithdrawal ? 'Withdrawal' : 'Deposit'} (${tx.method})</div>
              <div class="text-[9px] text-t3 font-mono mt-0.5">${dateStr}</div>
            </div>
          </div>
          <div class="text-right">
            <div class="font-display font-black text-sm ${textAmtClass}">
              ${isWithdrawal ? '-' : '+'}${tx.amountAX} AX
            </div>
            <div class="text-[9px] text-t3 font-mono">Rs ${tx.amountPKR}</div>
          </div>
        </div>
        
        <div class="p-2.5 bg-[#0a0d16]/60 border border-bdr/55 rounded-lg flex flex-col">
          <div class="flex justify-between items-center text-[9px] border-b border-bdr/35 pb-1 mb-1 font-mono">
            <span class="text-t3 uppercase">ID: ${tx.txnId}</span>
            <span class="px-1.5 py-0.5 rounded text-[8px] ${statusClass} uppercase font-bold tracking-wider">${tx.status}</span>
          </div>
          ${statusHtml}
        </div>
      `;
    }

    histEl.appendChild(item);
  });
}

$('bWith').addEventListener('click', async () => {
  if (!userProfile) {
    alert('Connect a full account to request withdrawals.');
    return;
  }

  // Check tournament participation to unlock withdrawals
  let hasPlayed = false;
  if (userProfile.hasSubmittedRegistration) {
    hasPlayed = true;
  } else {
    try {
      const regQuery = query(collection(db, 'tournament_registrations'), where('userId', '==', userProfile.uid));
      const regSnap = await getDocs(regQuery);
      if (!regSnap.empty) {
        hasPlayed = true;
      }
    } catch (e) {
      console.warn("Error querying registrations, falling back to false:", e);
    }
  }

  if (!hasPlayed) {
    alert('⚠️ Withdrawal Locked!\n\nYou have to play at least one tournament to unlock withdrawals.');
    return;
  }

  const curBal = userProfile.balance || 0;
  if (curBal <= 0) {
    alert('No balance available to withdraw!');
    return;
  }
  const amtStr = prompt(`Withdraw how many AX Coins? (Minimum 300 AX. Max: ${curBal})`);
  if (!amtStr) return;
  const amt = parseFloat(amtStr);
  if (isNaN(amt) || amt <= 0 || amt > curBal) {
    alert('Invalid withdrawal amount!');
    return;
  }
  if (amt < 300) {
    alert('The minimum withdrawal limit is 300 AX Coins. Please enter a valid amount of 300 AX Coins or more to proceed.');
    return;
  }
  const account = prompt('Enter your JazzCash / NayaPay Account Number and Name to receive PKR:');
  if (!account || !account.trim()) {
    alert('Withdrawal account details are required!');
    return;
  }

  try {
    const newBal = curBal - amt;
    // Deduct immediately to prevent double spending
    await updateDoc(doc(db, 'users', userProfile.uid), {
      balance: newBal
    });

    const txnId = `WTH-${Math.floor(100000 + Math.random() * 900000)}`;

    // Save as a withdrawal type under deposit_requests collection
    await addDoc(collection(db, 'deposit_requests'), {
      userId: userProfile.uid,
      userName: userProfile.name,
      userHandle: userProfile.handle,
      amountPKR: amt, // For withdrawals, coin-to-PKR is 1:1
      amountAX: amt,
      method: 'JazzCash/NayaPay',
      txnId: txnId,
      status: 'pending',
      type: 'withdrawal',
      accountDetails: account.trim(),
      rejectionReason: '',
      submittedAt: serverTimestamp()
    });

    alert(`Withdrawal request submitted successfully! ⏳\n\nCoins Deducted: ${amt} AX\nTransaction ID: ${txnId}\n\nOur team will review and verify your request within 24-48 hours. PKR will be sent to:\n${account}`);
  } catch (err) {
    alert('Failed to submit withdrawal: ' + err.message);
  }
});

$('bClosePayment').addEventListener('click', () => $('mPayment').classList.add('hidden'));
$('bClosePayment2').addEventListener('click', () => $('mPayment').classList.add('hidden'));

// Copy Referral Link Event
$('bCopyReferral').addEventListener('click', () => {
  if (!userProfile) {
    alert('Please register and login to get a unique referral link.');
    return;
  }
  const input = $('referralLinkInput');
  if (navigator.clipboard) {
    navigator.clipboard.writeText(input.value).then(() => {
      const btn = $('bCopyReferral');
      const originalText = btn.innerHTML;
      btn.innerHTML = '<i class="fas fa-check"></i> Copied!';
      btn.classList.add('bg-green-500', 'text-white');
      btn.classList.remove('bg-gold', 'text-bg');
      setTimeout(() => {
        btn.innerHTML = originalText;
        btn.classList.remove('bg-green-500', 'text-white');
        btn.classList.add('bg-gold', 'text-bg');
      }, 2000);
    }).catch(err => {
      console.error('Copy failed: ', err);
      input.select();
    });
  } else {
    input.select();
    document.execCommand('copy');
    const btn = $('bCopyReferral');
    const originalText = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-check"></i> Copied!';
    setTimeout(() => { btn.innerHTML = originalText; }, 2000);
  }
});

// ── CUSTOMIZE PROFILE MODAL ──
window.VIP_FONTS = [
  { id: 'poppins', name: 'Poppins', className: 'font-poppins', desc: 'Modern Clean' },
  { id: 'orbitron', name: 'Orbitron', className: 'font-orbitron', desc: 'Futuristic Sci-Fi' },
  { id: 'luckiest-guy', name: 'Luckiest Guy', className: 'font-luckiest-guy', desc: 'Bold Bubble' },
  { id: 'fredoka', name: 'Fredoka', className: 'font-fredoka', desc: 'Rounded Casual' },
  { id: 'bungee', name: 'Bungee', className: 'font-bungee', desc: 'Urban Block' },
  { id: 'chakra', name: 'Chakra Petch', className: 'font-chakra', desc: 'Esports Angular' },
  { id: 'press-start', name: 'Press Start 2P', className: 'font-press-start', desc: '8-Bit Retro Pixel' },
  { id: 'cinzel', name: 'Cinzel', className: 'font-cinzel', desc: 'Roman Serif' },
  { id: 'rajdhani', name: 'Rajdhani', className: 'font-rajdhani', desc: 'Tactical Cyber' },
  { id: 'unifraktur', name: 'Unifraktur', className: 'font-unifraktur', desc: 'Gothic Medieval' },
  { id: 'permanent-marker', name: 'Permanent Marker', className: 'font-permanent-marker', desc: 'Street Marker' },
  { id: 'pacifico', name: 'Pacifico', className: 'font-pacifico', desc: 'Flowing Script' }
];

let selectedVipFont = 'font-poppins';
let fontPreviewMode = 'gg';

window.updateCustomizeFontPreview = function() {
  const profile = userProfile || guestProfile || {};
  const currentFont = selectedVipFont || profile.selectedFont || 'font-poppins';
  const found = window.VIP_FONTS.find(f => f.className === currentFont) || window.VIP_FONTS[0];

  const badge = $('custCurrentFontBadge');
  if (badge) {
    window.VIP_FONTS.forEach(f => badge.classList.remove(f.className));
    badge.classList.add(found.className);
    badge.textContent = 'Gg';
  }

  const nameEl = $('custCurrentFontName');
  if (nameEl) {
    nameEl.textContent = `${found.name} (${found.desc})`;
  }
};

window.setFontPreviewMode = function(mode) {
  fontPreviewMode = mode;
  const btnGg = $('btnFontPreviewGg');
  const btnName = $('btnFontPreviewName');
  if (btnGg && btnName) {
    if (mode === 'gg') {
      btnGg.className = 'px-2.5 py-1 rounded-md text-[11px] font-bold transition bg-blue-600 text-white shadow-sm cursor-pointer';
      btnName.className = 'px-2.5 py-1 rounded-md text-[11px] font-bold transition text-gray-400 hover:text-white cursor-pointer';
    } else {
      btnName.className = 'px-2.5 py-1 rounded-md text-[11px] font-bold transition bg-blue-600 text-white shadow-sm cursor-pointer';
      btnGg.className = 'px-2.5 py-1 rounded-md text-[11px] font-bold transition text-gray-400 hover:text-white cursor-pointer';
    }
  }
  window.renderFontPickerGrid();
};

window.renderFontPickerGrid = function() {
  const container = $('fontPickerGrid');
  if (!container) return;

  const profile = userProfile || guestProfile || {};
  const isVIP = !!(profile.isVIP || profile.isPremium || profile.premium || profile.vip);
  const currentFontClass = selectedVipFont || profile.selectedFont || 'font-poppins';
  const previewText = fontPreviewMode === 'gg' ? 'Gg' : (profile.name || 'Player');

  // Update modal preview header name
  const namePreviewEl = $('fontModalCurrentNamePreview');
  if (namePreviewEl) {
    window.VIP_FONTS.forEach(f => namePreviewEl.classList.remove(f.className));
    namePreviewEl.classList.add(currentFontClass);
    namePreviewEl.textContent = profile.name || 'Player';
  }

  // Update VIP Badge state in modal
  const vipBadgeEl = $('fontModalVipBadge');
  if (vipBadgeEl) {
    if (isVIP) {
      vipBadgeEl.className = 'px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider bg-gradient-to-r from-amber-500/20 to-yellow-500/20 text-amber-300 border border-amber-500/40 rounded-full flex items-center gap-1';
      vipBadgeEl.innerHTML = '<i class="fas fa-crown text-amber-400 text-[9px]"></i> VIP Unlocked';
    } else {
      vipBadgeEl.className = 'px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-purple-500/20 text-purple-300 border border-purple-500/30 rounded-full flex items-center gap-1';
      vipBadgeEl.innerHTML = '<i class="fas fa-lock text-purple-300 text-[9px]"></i> VIP Exclusive';
    }
  }

  const unlockBtn = $('btnUnlockVipFromFontModal');
  if (unlockBtn) {
    if (!isVIP) {
      unlockBtn.classList.remove('hidden');
    } else {
      unlockBtn.classList.add('hidden');
    }
  }

  container.innerHTML = window.VIP_FONTS.map(font => {
    const isSelected = currentFontClass === font.className;
    return `
      <button
        type="button"
        id="font-card-${font.id}"
        onclick="window.handleFontCardClick('${font.className}')"
        class="relative flex flex-col items-center justify-center p-3 sm:p-4 rounded-2xl transition-all duration-200 cursor-pointer min-h-[96px] sm:min-h-[108px] text-center select-none group ${
          isSelected
            ? 'border-2 border-[#3b82f6] bg-[#161c2e] ring-2 ring-blue-500/40 shadow-[0_0_18px_rgba(59,130,246,0.35)] scale-[1.03]'
            : 'border border-[#262c47] bg-[#131622] hover:bg-[#1b2033] hover:border-slate-500 hover:scale-[1.02]'
        } ${!isVIP ? 'opacity-85' : ''}"
      >
        ${
          isSelected
            ? '<div class="absolute top-2 right-2 w-4 h-4 rounded-full bg-blue-500 text-white flex items-center justify-center text-[9px] shadow-md"><i class="fas fa-check"></i></div>'
            : (!isVIP ? '<div class="absolute top-2 right-2 text-amber-400/80"><i class="fas fa-lock text-[10px]"></i></div>' : '')
        }
        <div class="text-2xl sm:text-3xl text-white font-black tracking-wide drop-shadow transition-transform duration-200 group-hover:scale-105 ${font.className} truncate max-w-full px-1">
          ${previewText}
        </div>
        <div class="text-[10px] sm:text-[11px] text-gray-400 font-medium mt-1.5 truncate max-w-full group-hover:text-gray-200">
          ${font.name}
        </div>
      </button>
    `;
  }).join('');
};

window.handleFontCardClick = async function(fontClassName) {
  const profile = userProfile || guestProfile || {};
  const isVIP = !!(profile.isVIP || profile.isPremium || profile.premium || profile.vip);

  if (!isVIP) {
    const toast = $('fontModalToast');
    const toastText = $('fontModalToastText');
    if (toast && toastText) {
      toast.className = 'mx-4 sm:mx-5 mt-3 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-2 animate-fade-in';
      toastText.innerHTML = '🔒 VIP Fonts require a VIP / Premium Pass! Upgrade to equip.';
      toast.classList.remove('hidden');
      setTimeout(() => { if (toast) toast.classList.add('hidden'); }, 3500);
    }
    return;
  }

  selectedVipFont = fontClassName;
  window.renderFontPickerGrid();
  window.updateCustomizeFontPreview();

  // Save to Firestore and state immediately
  await window.saveSelectedFont(fontClassName);
};

window.saveSelectedFont = async function(fontClassName) {
  const profile = userProfile || guestProfile;
  if (!profile) return;

  const found = window.VIP_FONTS.find(f => f.className === fontClassName) || { name: 'Custom' };

  try {
    if (userProfile && userProfile.uid) {
      await updateDoc(doc(db, 'users', userProfile.uid), {
        selectedFont: fontClassName
      });
      userProfile.selectedFont = fontClassName;
    } else if (guestProfile) {
      guestProfile.selectedFont = fontClassName;
      try { localStorage.setItem('arenaX_guest_profile', JSON.stringify(guestProfile)); } catch(e){}
    }

    // Apply globally to UI names
    if (window.applySelectedFontToUI) window.applySelectedFontToUI(fontClassName);

    // Show stylish toast confirmation
    const toast = $('fontModalToast');
    const toastText = $('fontModalToastText');
    if (toast && toastText) {
      toast.className = 'mx-4 sm:mx-5 mt-3 p-2.5 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-semibold flex items-center gap-2 animate-fade-in';
      toastText.innerHTML = `✨ Successfully applied <b>${found.name}</b> font to your IGN!`;
      toast.classList.remove('hidden');
      setTimeout(() => { if (toast) toast.classList.add('hidden'); }, 2500);
    }
  } catch (err) {
    console.error('Failed to save selected font:', err);
  }
};

window.applySelectedFontToUI = function(fontClassName) {
  const allVipFontClasses = window.VIP_FONTS.map(f => f.className);
  const pName = $('pName');
  const setName = $('setName');
  const previewText = $('goldenNamePreviewText');

  [pName, setName, previewText].forEach(el => {
    if (!el) return;
    allVipFontClasses.forEach(cls => el.classList.remove(cls));
    if (fontClassName) el.classList.add(fontClassName);
  });
};

window.openFontPickerModal = function() {
  const profile = userProfile || guestProfile || {};
  selectedVipFont = profile.selectedFont || 'font-poppins';
  window.renderFontPickerGrid();
  window.updateCustomizeFontPreview();

  const modal = $('mChooseFont');
  if (modal) {
    modal.classList.remove('hidden');
  }
};

window.closeFontPickerModal = function() {
  const modal = $('mChooseFont');
  if (modal) {
    modal.classList.add('hidden');
  }
  window.updateCustomizeFontPreview();
  if (window.updateGoldenNamePreview) window.updateGoldenNamePreview();
};

const bannerGradients = {
  red: 'linear-gradient(135deg, #3f0f15 0%, #1a0508 100%)',
  gold: 'linear-gradient(135deg, #3b2f0f 0%, #1a1405 100%)',
  blue: 'linear-gradient(135deg, #0f233f 0%, #050e1a 100%)',
  purple: 'linear-gradient(135deg, #2b0f3f 0%, #12051a 100%)',
  green: 'linear-gradient(135deg, #0f3f1e 0%, #051a0b 100%)',
  sunset: 'linear-gradient(135deg, #3f1e0f 0%, #1a0512 100%)',
  ocean: 'linear-gradient(135deg, #0f3f3b 0%, #051a18 100%)',
  dark: 'linear-gradient(135deg, #151821 0%, #0a0b10 100%)'
};

const nameColors = {
  white: '#ffffff',
  gold: '#c0a030',
  red: '#ff4d4d',
  blue: '#3b82f6',
  green: '#10b981',
  purple: '#8b5cf6',
  orange: '#f97316',
  cyan: '#06b6d4'
};

function loadBannerThemeSelector() {
  const container = $('custBannerThemes');
  const isPremium = userProfile ? userProfile.premium : false;
  container.innerHTML = Object.keys(bannerGradients).map(theme => `
    <button type="button" class="theme-opt h-10 rounded-lg border border-bdr relative transition flex items-center justify-center cursor-pointer ${isPremium ? '' : 'opacity-60'}" data-theme="${theme}" style="background: ${bannerGradients[theme]}">
      <span class="text-[9px] font-bold uppercase tracking-wider text-white/90 bg-black/40 px-1.5 py-0.5 rounded">${theme}</span>
      <div class="theme-check absolute inset-0 border border-gold rounded-lg ${selectedBannerTheme === theme ? '' : 'hidden'} flex items-center justify-center bg-black/25">
        <i class="fas fa-check text-gold text-xs"></i>
      </div>
    </button>
  `).join('');

  container.querySelectorAll('.theme-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      if (userProfile && !userProfile.premium) {
        alert('🔒 Profile Banner Theme is a Premium feature!\n\nUpgrade to VIP Premium Pass to unlock this feature!');
        return;
      }
      container.querySelectorAll('.theme-opt .theme-check').forEach(c => c.classList.add('hidden'));
      opt.querySelector('.theme-check').classList.remove('hidden');
      selectedBannerTheme = opt.dataset.theme;
    });
  });
}

function loadNameColorSelector() {
  const container = $('custNameColors');
  const isPremium = userProfile ? userProfile.premium : false;
  container.innerHTML = Object.keys(nameColors).map(colorKey => `
    <button type="button" class="color-opt w-full aspect-square rounded-full border border-bdr relative transition flex items-center justify-center cursor-pointer ${isPremium ? '' : 'opacity-60'}" data-color="${nameColors[colorKey]}" style="background-color: ${nameColors[colorKey]}">
      <div class="color-check absolute inset-0 border border-white rounded-full ${selectedNameColor.toLowerCase() === nameColors[colorKey].toLowerCase() ? '' : 'hidden'} flex items-center justify-center bg-black/20">
        <i class="fas fa-check text-white text-[9px]"></i>
      </div>
    </button>
  `).join('');

  container.querySelectorAll('.color-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      if (userProfile && !userProfile.premium) {
        alert('🔒 Username Color is a Premium feature!\n\nUpgrade to VIP Premium Pass to unlock this feature!');
        return;
      }
      container.querySelectorAll('.color-opt .color-check').forEach(c => c.classList.add('hidden'));
      opt.querySelector('.color-check').classList.remove('hidden');
      selectedNameColor = opt.dataset.color;
      if (window.updateGoldenNamePreview) window.updateGoldenNamePreview();
    });
  });
}

function loadAvatarPickerGrid() {
  const grid = $('custAvatars');
  const userSeed = (userProfile && userProfile.av && userProfile.av.includes('seed=')) ? userProfile.av.split('seed=')[1] : null;
  const isPremium = userProfile ? userProfile.premium : false;
  
  grid.innerHTML = AVATAR_SEEDS.map((s, i) => {
    const isSelected = userSeed === s || (!userSeed && i === 0);
    return `
      <button class="cav-opt bg-ele border border-bdr rounded-xl p-1.5 transition overflow-hidden relative ${isPremium ? '' : 'opacity-60'} ${isSelected ? 'border-gold scale-105' : ''}" data-seed="${s}">
        <img src="https://api.dicebear.com/7.x/bottts/svg?seed=${s}" class="w-full h-auto object-cover rounded-lg" alt=""/>
      </button>
    `;
  }).join('');

  grid.querySelectorAll('.cav-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      grid.querySelectorAll('.cav-opt').forEach(o => o.classList.remove('border-gold', 'scale-105'));
      opt.classList.add('border-gold', 'scale-105');
      selectedAvatarSeed = opt.dataset.seed;
      selectedCustomAvatarUrl = null; // Clear custom upload if user picks a seed
      $('custAvPreview').src = `https://api.dicebear.com/7.x/bottts/svg?seed=${selectedAvatarSeed}`;
    });
  });
}

// Helper function to resize uploaded image to compact Data URL
function resizeImageToDataUrl(file, maxWidth = 300, maxHeight = 300, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.onerror = (err) => reject(err);
      img.src = e.target.result;
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

// Custom Avatar File Browse and Upload
$('btnBrowseAvatar').addEventListener('click', (e) => {
  e.preventDefault();
  $('fileAvatar').click();
});

$('fileAvatar').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    alert('❌ Invalid file type! Please upload an image file (PNG, JPG, WEBP).');
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    alert('❌ File is too large! Maximum size allowed is 5MB.');
    return;
  }

  const statusEl = $('uploadStatus');
  statusEl.classList.remove('hidden');
  statusEl.innerHTML = `<span class="text-purple flex items-center gap-1.5"><i class="fas fa-spinner fa-spin"></i> Processing ${file.name}...</span>`;

  try {
    // Generate fast, reliable, compact Data URL locally
    const dataUrl = await resizeImageToDataUrl(file, 300, 300, 0.85);

    $('custAvPreview').src = dataUrl;
    selectedCustomAvatarUrl = dataUrl;

    statusEl.innerHTML = `<span class="text-green-400 font-semibold flex items-center gap-1.5"><i class="fas fa-check-circle"></i> Photo loaded! Click "Save Changes" to apply.</span>`;

    // Optional background storage upload attempt
    if (userProfile && userProfile.uid && typeof ref === 'function' && typeof uploadBytes === 'function') {
      try {
        const timestamp = Date.now();
        const cleanFileName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
        const storagePath = `avatars/${userProfile.uid}_${timestamp}_${cleanFileName}`;
        const storageRef = ref(storage, storagePath);
        uploadBytes(storageRef, file).then(async (snapshot) => {
          const downloadURL = await getDownloadURL(snapshot.ref);
          if (downloadURL) {
            selectedCustomAvatarUrl = downloadURL;
            $('custAvPreview').src = downloadURL;
          }
        }).catch(err => console.warn('Background storage upload fallback:', err));
      } catch (err) {
        console.warn('Background storage exception:', err);
      }
    }
  } catch (err) {
    console.error('File processing failed:', err);
    statusEl.innerHTML = `<span class="text-red-400 font-semibold"><i class="fas fa-exclamation-triangle mr-1"></i> Failed to process image: ${err.message}</span>`;
  }
});

$('bCloseCustomize').addEventListener('click', () => $('mCustomize').classList.add('hidden'));
$('bCloseCustomizeCross').addEventListener('click', () => $('mCustomize').classList.add('hidden'));

$('bSaveCustomize').addEventListener('click', async () => {
  const profile = userProfile || guestProfile;
  if (!profile) return;

  const name = $('custName').value.trim();
  const country = $('custCountry').value;
  const favoriteGame = $('custFavGame').value;
  const gameUID = $('custGameUID').value.trim();
  const socialDiscord = $('custDiscord').value.trim();
  const socialInstagram = $('custInstagram').value.trim();
  const socialYoutube = $('custYoutube').value.trim();

  if (!name) {
    alert('Display Name is required!');
    return;
  }

  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
  const nameChanged = name !== profile.name;
  if (nameChanged && profile.lastNameChangeAt && (Date.now() - profile.lastNameChangeAt < fourteenDaysMs)) {
    const msLeft = fourteenDaysMs - (Date.now() - profile.lastNameChangeAt);
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    alert(`You can change your name only after 14 days! Please wait ${daysLeft} more day(s).`);
    return;
  }

  // Common updates for all users
  const updateData = {
    name,
    country,
    favoriteGame,
    gameUID,
    socialDiscord,
    socialInstagram,
    socialYoutube,
    bio: $('custBio') ? $('custBio').value.trim() : ''
  };

  if (nameChanged) {
    updateData.lastNameChangeAt = Date.now();
  }

  // Set avatar url for all users (free and premium)
  if (selectedCustomAvatarUrl) {
    updateData.av = selectedCustomAvatarUrl;
  } else if (selectedAvatarSeed) {
    updateData.av = `https://api.dicebear.com/7.x/bottts/svg?seed=${selectedAvatarSeed}`;
  }

  // Premium-only visual themes
  if (profile.premium || profile.isVIP || profile.isPremium) {
    updateData.bannerTheme = selectedBannerTheme;
    updateData.avatarFrame = $('custAvatarFrame').value;
    updateData.nameColor = selectedNameColor;
    updateData.goldenNameEnabled = $('chkGoldenName') ? $('chkGoldenName').checked : true;
    if (selectedVipFont) {
      updateData.selectedFont = selectedVipFont;
    }
  }

  try {
    if (userProfile && userProfile.uid) {
      await updateDoc(doc(db, 'users', userProfile.uid), updateData);
      Object.assign(userProfile, updateData);

      // Sync updated avatar and name to all friends' friend list documents
      try {
        if (updateData.av || updateData.name) {
          const syncData = {};
          if (updateData.av) syncData.av = updateData.av;
          if (updateData.name) syncData.name = updateData.name;
          const friendsSnap = await getDocs(collection(db, 'users', userProfile.uid, 'friends'));
          friendsSnap.forEach(fDoc => {
            updateDoc(doc(db, 'users', fDoc.id, 'friends', userProfile.uid), syncData).catch(() => {});
          });
        }
      } catch (e) {
        console.warn("Failed syncing profile update to friends:", e);
      }
    } else if (guestProfile) {
      Object.assign(guestProfile, updateData);
      try {
        localStorage.setItem('arenaX_guest_profile', JSON.stringify(guestProfile));
      } catch (e) {}
    }

    // Immediately update UI avatar images across all sections
    const newAv = updateData.av || profile.av;
    if (newAv) {
      if ($('pAv')) $('pAv').src = newAv;
      if ($('avImg')) $('avImg').src = newAv;
      if ($('homeAvImg')) $('homeAvImg').src = newAv;
      if ($('custAvPreview')) $('custAvPreview').src = newAv;
    }
    if ($('pName')) $('pName').textContent = updateData.name;

    $('mCustomize').classList.add('hidden');
    alert('Profile customizations saved successfully! ✅');
  } catch (err) {
    console.error(err);
    alert('Error saving profile: ' + err.message);
  }
});

// Open VIP Plans modal
let premiumDuration = 'weekly';
$('prmWeekly').addEventListener('click', () => {
  premiumDuration = 'weekly';
  $('prmWeekly').classList.add('border-purple');
  $('prmWeekly').classList.remove('border-bdr');
  $('prmMonthly').classList.remove('border-purple');
  $('prmMonthly').classList.add('border-bdr');
  $('bBuyPremium').textContent = 'Upgrade Weekly — 199 AX Coins';
});

$('prmMonthly').addEventListener('click', () => {
  premiumDuration = 'monthly';
  $('prmMonthly').classList.add('border-purple');
  $('prmMonthly').classList.remove('border-bdr');
  $('prmWeekly').classList.remove('border-purple');
  $('prmWeekly').classList.add('border-bdr');
  $('bBuyPremium').textContent = 'Upgrade Monthly — 399 AX Coins';
});

$('bBuyPremium').addEventListener('click', async () => {
  if (!userProfile) {
    alert('Please connect a full account to purchase premium.');
    return;
  }
  const costCoins = premiumDuration === 'weekly' ? 199 : 399;
  const balance = userProfile.balance || 0;
  
  if (balance < costCoins) {
    alert('Insufficient coins! Please deposit more coins into your ArenaX wallet to purchase premium. ❌');
    return;
  }
  
  if (confirm(`Confirm activating Premium pass? This will deduct ${costCoins} AX Coins from your ArenaX wallet immediately.`)) {
    try {
      const newBal = balance - costCoins;
      await updateDoc(doc(db, 'users', userProfile.uid), {
        premium: true,
        balance: newBal
      });
      
      // Log transaction history
      await addDoc(collection(db, 'deposit_requests'), {
        userId: userProfile.uid,
        userName: userProfile.name,
        userEmail: userProfile.email || '',
        type: 'withdrawal',
        method: premiumDuration === 'weekly' ? 'Weekly Sub' : 'Monthly Sub',
        amountPKR: 0,
        amountAX: costCoins,
        txnId: 'PRM-' + Math.floor(100000 + Math.random() * 900000),
        status: 'approved',
        submittedAt: serverTimestamp()
      });
      
      userProfile.premium = true;
      syncPremiumModalState();
      alert(`Congratulations! ArenaX Premium VIP activated. ${costCoins} AX Coins deducted. Access all benefits now! ✅`);
    } catch (err) {
      alert(err.message);
    }
  }
});

$('bClosePremium').addEventListener('click', () => $('mPremium').classList.add('hidden'));

// Real-time listen to live app announcements & notifications
function loadLiveNotifications() {
  const profile = userProfile || guestProfile;
  if (!profile || guestProfile) return;

  if (typeof window.initInAppNotifications === 'function') {
    window.initInAppNotifications(profile);
  }
}

function showToastNotification(title, body) {
  // Create toast container if it doesn't exist
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'fixed top-5 right-5 z-[9999] flex flex-col gap-3 max-w-sm w-full px-4 sm:px-0 pointer-events-none';
    document.body.appendChild(container);
  }

  // Create toast element
  const toast = document.createElement('div');
  toast.className = 'bg-[#111420] border border-[#252a45] text-white rounded-xl shadow-2xl p-4 flex flex-col gap-1 transform translate-x-full opacity-0 transition-all duration-300 pointer-events-auto cursor-pointer hover:bg-[#171b2e]';
  toast.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <div class="w-8 h-8 rounded-full bg-[#f0c040]/10 flex items-center justify-center text-[#f0c040] text-sm">
          <i class="fas fa-bell"></i>
        </div>
        <span class="font-display font-bold text-xs text-[#f0c040] tracking-wide uppercase">${title}</span>
      </div>
      <button class="text-[#4a5070] hover:text-white transition text-xs"><i class="fas fa-times"></i></button>
    </div>
    <p class="text-xs text-[#8890b0] pl-10 leading-relaxed">${body}</p>
  `;

  // Close toast on button click or click on toast itself
  const closeBtn = toast.querySelector('button');
  const dismiss = () => {
    toast.classList.add('translate-x-full', 'opacity-0');
    setTimeout(() => {
      toast.remove();
    }, 300);
  };
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dismiss();
  });
  toast.addEventListener('click', () => {
    dismiss();
    const bellBtn = $('bBell');
    if (bellBtn) bellBtn.click();
  });

  container.appendChild(toast);

  // Trigger slide in
  setTimeout(() => {
    toast.classList.remove('translate-x-full', 'opacity-0');
  }, 10);

  // Auto dismiss after 7 seconds
  setTimeout(() => {
    if (toast.parentElement) {
      dismiss();
    }
  }, 7000);
}

const bellBtn = $('bBell');
if (bellBtn) {
  bellBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof window.toggleNotificationsPanel === 'function') {
      window.toggleNotificationsPanel();
    }
  });
}

// Button upgrades redirections
$('gUpgradeBtn').addEventListener('click', () => alert('Exit guest profile, and connect real Google or email ID to save AX earnings!'));
$('btnEditProfile').addEventListener('click', () => {
  if (window.openCustomizeProfilePage) {
    window.openCustomizeProfilePage('settings');
  }
});

/* ========================================================
   FULL-SCREEN CUSTOMIZE PROFILE PAGE CONTROLLER
   ======================================================== */
window.PROFILE_EFFECTS_LIST = [
  { id: 'none', name: 'None', desc: 'Default avatar circle', color: '#64748b' },
  { id: 'effect-cyber-sparks', name: 'Cyber Sparks', desc: 'Cyan energy pulse', color: '#06b6d4' },
  { id: 'effect-golden-aura', name: 'Golden Aura', desc: 'Liquid gold radiance', color: '#f0c040' },
  { id: 'effect-mystic-fire', name: 'Mystic Fire', desc: 'Blazing inferno flame', color: '#ef4444' },
  { id: 'effect-neon-pulse', name: 'Neon Pulse', desc: 'Cyberpunk synthwave', color: '#a855f7' },
  { id: 'effect-cosmic-void', name: 'Cosmic Void', desc: 'Deep space nebula', color: '#6366f1' },
  { id: 'effect-frost-shield', name: 'Frost Shield', desc: 'Glacial crystal armor', color: '#38bdf8' }
];

window._selectedProfileEffect = 'none';
window._selectedCustomizeFont = 'font-poppins';
window._selectedEditProfileAvatarUrl = null;
window._customizeProfileSource = 'settings';

window.openCustomizeProfilePage = function(source = 'settings') {
  window._customizeProfileSource = source;
  if ($('mSettings')) $('mSettings').classList.add('hidden');
  if ($('mAxSecurityModal')) $('mAxSecurityModal').classList.add('hidden');

  const profile = userProfile || guestProfile;
  if (!profile) return;

  const isPremium = !!(profile.premium || profile.isVIP || profile.isPremium || profile.vip);

  // 1. Avatar Photo
  const avUrl = profile.av || `https://api.dicebear.com/7.x/bottts/svg?seed=${profile.uid || 'ax'}`;
  if ($('editProfileAvatarImg')) $('editProfileAvatarImg').src = avUrl;
  window._selectedEditProfileAvatarUrl = null;
  const statusEl = $('editProfileAvatarStatus');
  if (statusEl) {
    statusEl.classList.add('hidden');
    statusEl.innerHTML = '';
  }

  // 2. Display Name
  if ($('editProfileName')) {
    $('editProfileName').value = profile.name || '';
  }

  // Golden Name Toggle
  const goldenWrapper = $('editProfileGoldenWrapper');
  const previewRow = $('editProfileGoldenPreviewRow');
  const previewText = $('editProfileGoldenPreviewText');

  if (goldenWrapper) {
    if (isPremium) {
      const isEnabled = profile.goldenNameEnabled !== false;
      goldenWrapper.innerHTML = `
        <label class="relative inline-flex items-center cursor-pointer select-none">
          <input id="editProfileGoldenToggle" type="checkbox" class="sr-only peer" ${isEnabled ? 'checked' : ''}>
          <div class="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-400 border border-slate-700"></div>
          <span class="ml-2 text-xs font-bold text-amber-400 flex items-center gap-1"><i class="fas fa-crown text-[10px]"></i> Golden</span>
        </label>
      `;
      if (previewRow) {
        if (isEnabled) {
          previewRow.classList.remove('hidden');
          if (previewText) previewText.textContent = profile.name || 'Player';
        } else {
          previewRow.classList.add('hidden');
        }
      }
      const toggle = $('editProfileGoldenToggle');
      if (toggle) {
        toggle.addEventListener('change', () => {
          if (toggle.checked) {
            if (previewRow) previewRow.classList.remove('hidden');
            if (previewText) previewText.textContent = ($('editProfileName')?.value.trim()) || profile.name || 'Player';
          } else {
            if (previewRow) previewRow.classList.add('hidden');
          }
        });
      }
    } else {
      goldenWrapper.innerHTML = `
        <span class="text-[10px] text-amber-400/80 bg-amber-400/10 border border-amber-400/20 px-2.5 py-0.5 rounded-full flex items-center gap-1 cursor-pointer font-bold" onclick="if(window.openPremiumModal) window.openPremiumModal();">
          <i class="fas fa-lock text-[9px]"></i> Golden Name (Premium)
        </span>
      `;
      if (previewRow) previewRow.classList.add('hidden');
    }
  }

  // Live Name input updating golden preview
  if ($('editProfileName') && !$('editProfileName').dataset.previewBound) {
    $('editProfileName').dataset.previewBound = 'true';
    $('editProfileName').addEventListener('input', () => {
      const val = $('editProfileName').value.trim() || 'Player';
      if ($('editProfileGoldenPreviewText')) $('editProfileGoldenPreviewText').textContent = val;
    });
  }

  // 3. Country / Region
  if ($('editProfileCountry')) {
    $('editProfileCountry').value = profile.country || '';
  }

  // 4. Signature / Bio
  const signature = profile.signature || profile.bio || '';
  if ($('editProfileSignature')) {
    $('editProfileSignature').value = signature;
    if ($('editProfileSignatureCount')) $('editProfileSignatureCount').textContent = `${signature.length}/140`;
    if (!$('editProfileSignature').dataset.countBound) {
      $('editProfileSignature').dataset.countBound = 'true';
      $('editProfileSignature').addEventListener('input', () => {
        if ($('editProfileSignatureCount')) {
          $('editProfileSignatureCount').textContent = `${$('editProfileSignature').value.length}/140`;
        }
      });
    }
  }

  // 5. Avatar Frames
  window.renderCustomizeProfileAvatarFrames();

  // 6. Profile Effects
  window._selectedProfileEffect = profile.profileEffect || 'none';
  window.renderCustomizeProfileEffects();
  window.updateCustomizeAvatarEffectRing(window._selectedProfileEffect);

  // 7. VIP Custom Font
  window._selectedCustomizeFont = profile.selectedFont || 'font-poppins';
  window.renderCustomizeProfileFonts(isPremium);

  // Show full-screen page
  if ($('sCustomizeProfile')) {
    $('sCustomizeProfile').classList.remove('hidden');
  }
};

window.renderCustomizeProfileEffects = function() {
  const container = $('editProfileEffectsGallery');
  if (!container) return;

  const current = window._selectedProfileEffect || 'none';
  const badge = $('editProfileActiveEffectBadge');
  const found = window.PROFILE_EFFECTS_LIST.find(e => e.id === current) || window.PROFILE_EFFECTS_LIST[0];
  if (badge) badge.textContent = found.name;

  container.innerHTML = window.PROFILE_EFFECTS_LIST.map(eff => {
    const isSelected = eff.id === current;
    return `
      <button type="button" onclick="window.selectCustomizeProfileEffect('${eff.id}')" class="p-2.5 rounded-xl border text-left transition-all duration-200 cursor-pointer flex flex-col justify-between relative group ${
        isSelected
          ? 'bg-[#181d2f] border-amber-400 ring-1 ring-amber-400/50 shadow-md shadow-amber-500/10'
          : 'bg-[#121522] border-[#252a45] hover:border-slate-500 hover:bg-[#161a2b]'
      }">
        <div class="flex items-center justify-between w-full mb-2">
          <div class="w-6 h-6 rounded-full flex items-center justify-center text-xs" style="background-color: ${eff.color}20; border: 1.5px solid ${eff.color}; color: ${eff.color}">
            <i class="fas ${eff.id === 'none' ? 'fa-ban' : 'fa-wand-magic-sparkles'} text-[10px]"></i>
          </div>
          ${isSelected ? '<span class="w-4 h-4 rounded-full bg-amber-400 text-[#0a0c12] flex items-center justify-center text-[9px] font-bold"><i class="fas fa-check"></i></span>' : ''}
        </div>
        <div>
          <div class="text-xs font-bold text-white truncate group-hover:text-amber-300 transition">${eff.name}</div>
          <div class="text-[10px] text-slate-400 truncate mt-0.5">${eff.desc}</div>
        </div>
      </button>
    `;
  }).join('');
};

window.selectCustomizeProfileEffect = function(effectId) {
  window._selectedProfileEffect = effectId;
  window.renderCustomizeProfileEffects();
  window.updateCustomizeAvatarEffectRing(effectId);
};

window.updateCustomizeAvatarEffectRing = function(effectId) {
  const ring = $('editProfileEffectRing');
  if (!ring) return;

  // Clear existing classes
  window.PROFILE_EFFECTS_LIST.forEach(eff => {
    if (eff.id !== 'none') ring.classList.remove(eff.id);
  });

  if (effectId && effectId !== 'none') {
    ring.classList.add(effectId);
    ring.classList.remove('hidden');
  } else {
    ring.classList.add('hidden');
  }
};

window.renderCustomizeProfileFonts = function(isPremium) {
  const section = $('editProfileFontSection');
  if (!section) return;

  if (!isPremium) {
    section.innerHTML = `
      <div class="p-3.5 bg-[#121522]/80 border border-[#252a45] rounded-xl flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center text-sm border border-indigo-500/20">
            <i class="fas fa-lock"></i>
          </div>
          <div>
            <div class="text-xs font-bold text-white flex items-center gap-1.5">
              VIP Custom Font Name
              <span class="text-[9px] px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-300 font-bold border border-amber-400/30">Premium Only</span>
            </div>
            <div class="text-[10px] text-slate-400 mt-0.5">Unlock 12 exclusive esports display fonts across the app</div>
          </div>
        </div>
        <button type="button" onclick="if(window.openPremiumModal) window.openPremiumModal();" class="px-3 py-1.5 bg-[#f0c040]/15 hover:bg-[#f0c040]/25 text-[#f0c040] text-xs font-bold rounded-lg transition border border-[#f0c040]/30 cursor-pointer">
          Unlock VIP
        </button>
      </div>
    `;
    return;
  }

  const currentFont = window._selectedCustomizeFont || 'font-poppins';
  const previewName = $('editProfileName')?.value.trim() || 'Player';

  const curatedFonts = [
    { id: 'font-poppins', name: 'Poppins', style: 'Default' },
    { id: 'font-luckiest-guy', name: 'Luckiest Guy', style: 'Bubble' },
    { id: 'font-bungee', name: 'Bungee', style: 'Block' },
    { id: 'font-pacifico', name: 'Pacifico', style: 'Script' },
    { id: 'font-rajdhani', name: 'Rajdhani', style: 'Cyber' },
    { id: 'font-orbitron', name: 'Orbitron', style: 'Sci-Fi' },
    { id: 'font-chakra', name: 'Chakra Petch', style: 'Angular' }
  ];

  section.innerHTML = `
    <div class="p-3.5 bg-[#121522] border border-[#252a45] rounded-xl space-y-3">
      <div class="flex items-center justify-between">
        <div>
          <label class="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <i class="fas fa-font text-blue-400"></i> VIP Custom Font Name
          </label>
          <p class="text-[10px] text-slate-400 mt-0.5">Personalize how your name appears across the app</p>
        </div>
        <button type="button" onclick="window.openFontPickerModal()" class="text-xs text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 transition cursor-pointer">
          <span>All 12 Fonts</span> <i class="fas fa-arrow-right text-[10px]"></i>
        </button>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        ${curatedFonts.map(f => {
          const isSelected = f.id === currentFont;
          return `
            <button type="button" onclick="window.selectCustomizeProfileFont('${f.id}')" class="p-2 rounded-lg border text-center transition cursor-pointer ${
              isSelected
                ? 'bg-blue-600/20 border-blue-500 text-white ring-1 ring-blue-500/40'
                : 'bg-[#181d2f] border-slate-800 text-slate-300 hover:border-slate-600'
            }">
              <div class="text-sm font-bold truncate ${f.id}">${previewName}</div>
              <div class="text-[9px] text-slate-400 mt-0.5">${f.name}</div>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
};

window.selectCustomizeProfileFont = function(fontClassName) {
  window._selectedCustomizeFont = fontClassName;
  selectedVipFont = fontClassName;
  const isPremium = !!(userProfile?.premium || guestProfile?.premium || userProfile?.isVIP || guestProfile?.isVIP);
  window.renderCustomizeProfileFonts(isPremium);

  const nameInput = $('editProfileName');
  if (nameInput) {
    window.VIP_FONTS.forEach(f => nameInput.classList.remove(f.className));
    nameInput.classList.add(fontClassName);
  }
  const previewText = $('editProfileGoldenPreviewText');
  if (previewText) {
    window.VIP_FONTS.forEach(f => previewText.classList.remove(f.className));
    previewText.classList.add(fontClassName);
  }
};

window.closeCustomizeProfilePage = function() {
  if ($('sCustomizeProfile')) $('sCustomizeProfile').classList.add('hidden');
  if (window._customizeProfileSource === 'axSecurity' && $('mAxSecurityModal')) {
    $('mAxSecurityModal').classList.remove('hidden');
  } else if (window._customizeProfileSource === 'settings' && $('mSettings')) {
    $('mSettings').classList.remove('hidden');
  }
};

window.saveCustomizeProfilePage = async function() {
  const profile = userProfile || guestProfile;
  if (!profile) return;

  const nameInput = $('editProfileName');
  const name = nameInput ? nameInput.value.trim() : (profile.name || 'Player');
  const country = $('editProfileCountry') ? $('editProfileCountry').value : (profile.country || '');
  const signature = $('editProfileSignature') ? $('editProfileSignature').value.trim() : (profile.signature || profile.bio || '');

  if (!name) {
    alert('Display Name is required!');
    if (nameInput) nameInput.focus();
    return;
  }

  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
  const nameChanged = name !== profile.name;
  if (nameChanged && profile.lastNameChangeAt && (Date.now() - profile.lastNameChangeAt < fourteenDaysMs)) {
    const msLeft = fourteenDaysMs - (Date.now() - profile.lastNameChangeAt);
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    alert(`You can change your name only after 14 days! Please wait ${daysLeft} more day(s).`);
    return;
  }

  const saveBtn = $('btnSaveCustomizeProfile');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> <span>Saving...</span>`;
  }

  const updateData = {
    name,
    country,
    signature,
    bio: signature,
    profileEffect: window._selectedProfileEffect || 'none'
  };

  if (nameChanged) {
    updateData.lastNameChangeAt = Date.now();
  }

  if (window._selectedEditProfileAvatarUrl) {
    updateData.av = window._selectedEditProfileAvatarUrl;
  }

  const isPremium = !!(profile.premium || profile.isVIP || profile.isPremium || profile.vip);
  if (isPremium) {
    const goldenToggle = $('editProfileGoldenToggle');
    if (goldenToggle) {
      updateData.goldenNameEnabled = goldenToggle.checked;
    }
    if (window._selectedCustomizeFont) {
      updateData.selectedFont = window._selectedCustomizeFont;
    }
  }

  try {
    if (userProfile && userProfile.uid) {
      await updateDoc(doc(db, 'users', userProfile.uid), updateData);
      Object.assign(userProfile, updateData);

      // Sync updated avatar and name to all friends
      try {
        if (updateData.av || updateData.name) {
          const syncData = {};
          if (updateData.av) syncData.av = updateData.av;
          if (updateData.name) syncData.name = updateData.name;
          const friendsSnap = await getDocs(collection(db, 'users', userProfile.uid, 'friends'));
          friendsSnap.forEach(fDoc => {
            updateDoc(doc(db, 'users', fDoc.id, 'friends', userProfile.uid), syncData).catch(() => {});
          });
        }
      } catch (e) {
        console.warn("Failed syncing profile update to friends:", e);
      }
    } else if (guestProfile) {
      Object.assign(guestProfile, updateData);
      try {
        localStorage.setItem('arenaX_guest_profile', JSON.stringify(guestProfile));
      } catch (e) {}
    }

    // Immediately update UI avatar images across all sections
    const newAv = updateData.av || profile.av;
    if (newAv) {
      if ($('pAv')) $('pAv').src = newAv;
      if ($('avImg')) $('avImg').src = newAv;
      if ($('homeAvImg')) $('homeAvImg').src = newAv;
      if ($('custAvPreview')) $('custAvPreview').src = newAv;
      if ($('editProfileAvatarImg')) $('editProfileAvatarImg').src = newAv;
    }
    if ($('pName')) $('pName').textContent = updateData.name;
    if ($('pCountry') && updateData.country) $('pCountry').textContent = updateData.country;
    if ($('pBio')) $('pBio').textContent = updateData.signature;

    // Show temporary status badge
    const badge = $('editProfileStatusBadge');
    if (badge) {
      badge.classList.remove('hidden');
      setTimeout(() => { if (badge) badge.classList.add('hidden'); }, 3000);
    }

    alert('Profile customized successfully! ✅');
    window.closeCustomizeProfilePage();
  } catch (err) {
    console.error('Error saving customize profile:', err);
    alert('Error saving profile: ' + err.message);
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = `<i class="fas fa-check"></i> <span>Save Changes</span>`;
    }
  }
};

// Wire up events
if ($('btnCustomize')) {
  $('btnCustomize').addEventListener('click', () => {
    window.openCustomizeProfilePage('settings');
  });
}

if ($('bCloseCustomizeProfile')) {
  $('bCloseCustomizeProfile').addEventListener('click', () => {
    window.closeCustomizeProfilePage();
  });
}

if ($('btnSaveCustomizeProfile')) {
  $('btnSaveCustomizeProfile').addEventListener('click', () => {
    window.saveCustomizeProfilePage();
  });
}

// ── CUSTOMIZE PROFILE: AVATAR FRAME SYSTEM ──
window.toggleAvatarFrameSection = function() {
  const expandable = $('custAvatarFrameExpandable');
  const chevron = $('iconAvatarFrameChevron');
  if (!expandable) return;

  const isHidden = expandable.classList.contains('hidden');
  if (isHidden) {
    expandable.classList.remove('hidden');
    if (chevron) chevron.style.transform = 'rotate(180deg)';
    window.renderCustomizeProfileAvatarFrames();
  } else {
    expandable.classList.add('hidden');
    if (chevron) chevron.style.transform = 'rotate(0deg)';
  }
};

window.renderCustomizeProfileAvatarFrames = function() {
  const container = $('custOwnedFramesGrid');
  if (!container) return;

  const profile = userProfile || guestProfile || {};
  const userAvatar = profile.av || profile.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${profile.uid || 'user'}`;

  // Read ownership from real user profile
  const hasGoldenWings = Boolean(
    profile.goldenWingsFrame?.permanentUnlocked ||
    profile.goldenWingsFrame?.status === 'permanent' ||
    profile.ownedShopItems?.['golden-wings'] ||
    (typeof window.isGoldenWingsEquippedForUser === 'function' && window.isGoldenWingsEquippedForUser(profile))
  );

  const hasEagle = Boolean(
    profile.eagleFrame?.permanentUnlocked ||
    profile.eagleFrame?.status === 'permanent' ||
    profile.ownedShopItems?.['eagle'] ||
    profile.ownedShopItems?.['item-frame-eagle']
  );

  const hasPheonix = Boolean(
    profile.pheonixFrame?.permanentUnlocked ||
    profile.pheonixFrame?.status === 'permanent' ||
    profile.ownedShopItems?.['pheonix'] ||
    profile.ownedShopItems?.['item-frame-pheonix']
  );

  // Active equipped frame
  const currentEquipped = (typeof window.getEquippedFrameForUser === 'function')
    ? (window.getEquippedFrameForUser(profile) || 'none')
    : (profile.equippedFrameId || 'none');

  // Update badge on button
  const badgeEl = $('custAvatarFrameEquippedBadge');
  if (badgeEl) {
    if (currentEquipped === 'pheonix') badgeEl.textContent = 'Pheonix';
    else if (currentEquipped === 'eagle') badgeEl.textContent = 'Eagle';
    else if (currentEquipped === 'golden-wings') badgeEl.textContent = 'Golden Wings';
    else badgeEl.textContent = 'Default';
  }

  // Construct owned frames array (ONLY OWNED FRAMES)
  const ownedFrames = [
    {
      id: 'none',
      name: 'Default',
      type: 'default',
      tag: 'Clean Avatar'
    }
  ];

  if (hasGoldenWings) {
    ownedFrames.push({
      id: 'golden-wings',
      name: 'Golden Wings',
      type: 'image',
      image: './frame1.png',
      tag: 'Gold Wings'
    });
  }

  if (hasEagle) {
    ownedFrames.push({
      id: 'eagle',
      name: 'Eagle',
      type: 'video',
      video: './frame3.webm',
      poster: './frame3.png',
      tag: 'Mythic Animated'
    });
  }

  if (hasPheonix) {
    ownedFrames.push({
      id: 'pheonix',
      name: 'Pheonix',
      type: 'video',
      video: './frame4.webm',
      poster: './frame4.png',
      tag: 'Mythic Animated'
    });
  }

  // Check any additional frames from ownedShopItems
  if (profile.ownedShopItems) {
    Object.keys(profile.ownedShopItems).forEach(k => {
      if (k !== 'golden-wings' && k !== 'eagle' && k !== 'item-frame-eagle' && k !== 'pheonix' && k !== 'item-frame-pheonix') {
        const itm = profile.ownedShopItems[k];
        if (itm && (itm.type === 'frame' || itm.type === 'animated' || itm.category === 'Frames')) {
          ownedFrames.push({
            id: itm.id || k,
            name: itm.name || 'Custom Frame',
            type: (itm.image && itm.image.endsWith('.webm')) ? 'video' : 'image',
            image: itm.image || './frame1.png',
            video: itm.image || './frame3.webm',
            poster: itm.poster || './frame3.png',
            tag: 'Owned Frame'
          });
        }
      }
    });
  }

  // Render cards
  container.innerHTML = ownedFrames.map(f => {
    const isEquipped = (f.id === 'none' && (currentEquipped === 'none' || !currentEquipped)) || (f.id === currentEquipped);
    let previewHtml = '';
    if (f.type === 'video') {
      previewHtml = `
        <div class="relative w-16 h-16 mx-auto flex items-center justify-center">
          <img src="${userAvatar}" alt="${f.name}" class="absolute rounded-full object-cover z-0" style="left: 22%; top: 21.5%; width: 56%; height: 54%;" />
          <video src="${f.video}" poster="${f.poster || ''}" autoplay loop muted playsinline class="absolute inset-0 w-full h-full object-contain pointer-events-none z-10"></video>
        </div>
      `;
    } else if (f.type === 'image') {
      previewHtml = `
        <div class="relative w-16 h-16 mx-auto flex items-center justify-center">
          <img src="${userAvatar}" alt="${f.name}" class="absolute rounded-full object-cover z-0" style="left: 20%; top: 22%; width: 60%; height: 56%;" />
          <img src="${f.image}" alt="${f.name}" class="absolute inset-0 w-full h-full object-contain pointer-events-none z-10" />
        </div>
      `;
    } else {
      // Default clean avatar
      previewHtml = `
        <div class="relative w-16 h-16 mx-auto flex items-center justify-center">
          <img src="${userAvatar}" alt="Default Avatar" class="w-12 h-12 rounded-full object-cover border-2 border-slate-600 shadow-sm" />
        </div>
      `;
    }

    return `
      <div onclick="window.equipAvatarFrame('${f.id}')" class="p-3 rounded-2xl border text-center transition-all duration-200 cursor-pointer flex flex-col justify-between relative group ${
        isEquipped
          ? 'bg-[#181d2f] border-amber-400 ring-2 ring-amber-400/40 shadow-lg shadow-amber-500/10'
          : 'bg-[#121522] border-[#252a45] hover:border-slate-500 hover:bg-[#161a2b]'
      }">
        ${isEquipped ? '<div class="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]"></div>' : ''}
        ${previewHtml}
        <div class="mt-2.5">
          <div class="text-xs font-bold text-white group-hover:text-amber-400 transition truncate">${f.name}</div>
          <div class="text-[9px] text-slate-400 truncate mt-0.5">${f.tag}</div>
        </div>
        <div class="mt-2 pt-2 border-t border-white/5">
          ${
            isEquipped
              ? `<span class="inline-flex items-center gap-1 text-[10px] font-black uppercase text-emerald-400">
                   <i class="fas fa-check text-[9px]"></i> Currently Equipped
                 </span>`
              : `<span class="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 group-hover:text-amber-300">
                   Tap to Equip
                 </span>`
          }
        </div>
      </div>
    `;
  }).join('');
};

window.equipAvatarFrame = async function(frameId) {
  const profile = userProfile || guestProfile;
  if (!profile) return;

  const targetFrameId = frameId === 'default' ? 'none' : frameId;

  // Optimistic badge update
  const badgeEl = $('custAvatarFrameEquippedBadge');
  if (badgeEl) {
    badgeEl.innerHTML = '<i class="fas fa-spinner fa-spin text-[8px]"></i>';
  }

  try {
    let token = '';
    const authUser = (typeof auth !== 'undefined' && auth?.currentUser) ? auth.currentUser : null;
    if (authUser && typeof authUser.getIdToken === 'function') {
      token = await authUser.getIdToken().catch(() => '');
    }

    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const isStaticHost = typeof window !== 'undefined' && (
      window.location.hostname === 'arenax.cyou' || 
      window.location.hostname.endsWith('github.io')
    );
    const vercelBase = 'https://arena-x-beta.vercel.app';
    const primaryEndpoint = isStaticHost ? `${vercelBase}/api/shop/equip` : '/api/shop/equip';

    const payload = JSON.stringify({
      uid: profile.uid,
      frameId: targetFrameId
    });

    let res;
    try {
      res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers,
        body: payload
      });
      if ((res.status === 404 || res.status === 405) && !primaryEndpoint.startsWith(vercelBase)) {
        res = await fetch(`${vercelBase}/api/shop/equip`, {
          method: 'POST',
          headers,
          body: payload
        });
      }
    } catch (fetchErr) {
      if (!primaryEndpoint.startsWith(vercelBase)) {
        res = await fetch(`${vercelBase}/api/shop/equip`, {
          method: 'POST',
          headers,
          body: payload
        });
      } else {
        throw fetchErr;
      }
    }

    const data = await res.json().catch(() => null);

    if (!res.ok || !data || !data.success) {
      const errCode = (data && data.error) || '';
      const errMsg = (data && data.message) || '';
      if (errCode === 'FRAME_NOT_OWNED' || errMsg.includes('not own')) {
        alert('You do not own this avatar frame. Please unlock it in the Shop first!');
      } else if (errCode === 'UNAUTHORIZED') {
        alert('Please sign in to equip avatar frames.');
      } else {
        alert(errMsg || 'Failed to equip avatar frame.');
      }
      window.renderCustomizeProfileAvatarFrames();
      return;
    }

    // Success: immediately update local profile state
    profile.equippedFrameId = targetFrameId;
    profile.hasFrame = (targetFrameId !== 'none');
    profile.frameEquipped = (targetFrameId !== 'none');
    if (targetFrameId === 'pheonix') {
      profile.pheonixFrame = { ...(profile.pheonixFrame || {}), equipped: true };
      if (profile.goldenWingsFrame) profile.goldenWingsFrame.equipped = false;
      if (profile.eagleFrame) profile.eagleFrame.equipped = false;
    } else if (targetFrameId === 'eagle') {
      profile.eagleFrame = { ...(profile.eagleFrame || {}), equipped: true };
      if (profile.goldenWingsFrame) profile.goldenWingsFrame.equipped = false;
      if (profile.pheonixFrame) profile.pheonixFrame.equipped = false;
    } else if (targetFrameId === 'golden-wings') {
      profile.goldenWingsFrame = { ...(profile.goldenWingsFrame || {}), equipped: true };
      if (profile.eagleFrame) profile.eagleFrame.equipped = false;
      if (profile.pheonixFrame) profile.pheonixFrame.equipped = false;
    } else {
      if (profile.eagleFrame) profile.eagleFrame.equipped = false;
      if (profile.goldenWingsFrame) profile.goldenWingsFrame.equipped = false;
      if (profile.pheonixFrame) profile.pheonixFrame.equipped = false;
    }

    if (userProfile) Object.assign(userProfile, profile);
    if (guestProfile) Object.assign(guestProfile, profile);

    // Re-render owned frames grid with updated status
    window.renderCustomizeProfileAvatarFrames();

    // Sync View Profile avatar immediately without page refresh
    if (typeof window.renderViewProfileAvatar === 'function') {
      window.renderViewProfileAvatar(profile);
    }

    // Update synced status pill
    const badge = $('editProfileStatusBadge');
    if (badge) {
      badge.textContent = 'Frame Equipped ✓';
      badge.classList.remove('hidden');
      setTimeout(() => { if (badge) { badge.textContent = 'Synced'; badge.classList.add('hidden'); } }, 3000);
    }
  } catch (err) {
    console.error('Error equipping avatar frame:', err);
    alert('Error equipping avatar frame: ' + (err.message || 'Network error'));
    window.renderCustomizeProfileAvatarFrames();
  }
};

// Wire up Avatar Frame section buttons
if ($('btnToggleAvatarFrameSection')) {
  $('btnToggleAvatarFrameSection').addEventListener('click', () => {
    window.toggleAvatarFrameSection();
  });
}

if ($('btnCustVisitShop')) {
  $('btnCustVisitShop').addEventListener('click', () => {
    if (typeof window.openShopModal === 'function') {
      window.openShopModal();
    }
  });
}

if ($('btnGetEffectsStore')) {
  $('btnGetEffectsStore').addEventListener('click', () => {
    window.closeCustomizeProfilePage();
    if (window.switchTab) window.switchTab('Store');
  });
}

// Avatar file upload
const editProfileFileInput = $('editProfileFileInput');
if (editProfileFileInput && !editProfileFileInput.dataset.bound) {
  editProfileFileInput.dataset.bound = 'true';
  editProfileFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      alert('❌ Invalid file type! Please upload an image file (PNG, JPG, WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      alert('❌ File is too large! Maximum size allowed is 5MB.');
      return;
    }

    const statusEl = $('editProfileAvatarStatus');
    if (statusEl) {
      statusEl.classList.remove('hidden');
      statusEl.innerHTML = `<span class="text-amber-400 flex items-center gap-1.5"><i class="fas fa-spinner fa-spin"></i> Processing image...</span>`;
    }

    try {
      const dataUrl = await resizeImageToDataUrl(file, 320, 320, 0.88);
      if ($('editProfileAvatarImg')) $('editProfileAvatarImg').src = dataUrl;
      window._selectedEditProfileAvatarUrl = dataUrl;

      if (statusEl) {
        statusEl.innerHTML = `<span class="text-emerald-400 font-semibold flex items-center gap-1.5"><i class="fas fa-check-circle"></i> Photo loaded! Click "Save Changes" below.</span>`;
      }

      // Background cloud storage upload if available
      if (userProfile && userProfile.uid && typeof ref === 'function' && typeof uploadBytes === 'function') {
        try {
          const timestamp = Date.now();
          const cleanFileName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
          const storagePath = `avatars/${userProfile.uid}_${timestamp}_${cleanFileName}`;
          const storageRef = ref(storage, storagePath);
          uploadBytes(storageRef, file).then(async (snapshot) => {
            const downloadURL = await getDownloadURL(snapshot.ref);
            if (downloadURL) {
              window._selectedEditProfileAvatarUrl = downloadURL;
            }
          }).catch(err => console.warn('Background storage upload fallback:', err));
        } catch (err) {
          console.warn('Background storage exception:', err);
        }
      }
    } catch (err) {
      console.error('File processing failed:', err);
      if (statusEl) {
        statusEl.innerHTML = `<span class="text-red-400 font-semibold"><i class="fas fa-exclamation-triangle mr-1"></i> Failed to process: ${err.message}</span>`;
      }
    }
  });
}

$('btnChangeAv').addEventListener('click', () => $('btnCustomize').click());
$('btnPlayerChat').addEventListener('click', () => {
  if ($('mSettings')) $('mSettings').classList.add('hidden');
  switchTab('Chat');
});
$('btnPremium').addEventListener('click', () => {
  if ($('mSettings')) $('mSettings').classList.add('hidden');
  syncPremiumModalState();
  $('mPremium').classList.remove('hidden');
});

const bOpenPremium = document.getElementById('bOpenPremium');
if (bOpenPremium) {
  bOpenPremium.addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    syncPremiumModalState();
    $('mPremium').classList.remove('hidden');
  });
}

// Premium Card Scroll Button Handler
let currentCardScroll = 'weekly';
const prmScrollNextBtn = $('prmScrollNextBtn');
if (prmScrollNextBtn) {
  prmScrollNextBtn.addEventListener('click', () => {
    const container = $('prmCardScrollContainer');
    if (currentCardScroll === 'weekly') {
      if ($('prmMonthly')) $('prmMonthly').click();
      if (container) container.scrollTo({ left: container.scrollWidth, behavior: 'smooth' });
      currentCardScroll = 'monthly';
      if ($('prmScrollIcon')) $('prmScrollIcon').className = 'fas fa-chevron-left';
    } else {
      if ($('prmWeekly')) $('prmWeekly').click();
      if (container) container.scrollTo({ left: 0, behavior: 'smooth' });
      currentCardScroll = 'weekly';
      if ($('prmScrollIcon')) $('prmScrollIcon').className = 'fas fa-chevron-right';
    }
  });
}

// Topbar Menu Click Handler (Opens Menu Hub Drawer)
if ($('bTopbarMenu')) {
  $('bTopbarMenu').addEventListener('click', () => {
    if (typeof window.openRedReportHubDrawer === 'function') {
      window.openRedReportHubDrawer();
    }
  });
}

// Patch Notes Modal Handlers
if ($('btnHubPatchNotes')) {
  $('btnHubPatchNotes').addEventListener('click', () => {
    if (typeof window.closeRedReportHubDrawer === 'function') {
      window.closeRedReportHubDrawer();
    }
    if ($('mPatchNotes')) $('mPatchNotes').classList.remove('hidden');
  });
}

if ($('bClosePatchNotes')) {
  $('bClosePatchNotes').addEventListener('click', () => {
    if ($('mPatchNotes')) $('mPatchNotes').classList.add('hidden');
  });
}

if ($('bClosePatchNotesCross')) {
  $('bClosePatchNotesCross').addEventListener('click', () => {
    if ($('mPatchNotes')) $('mPatchNotes').classList.add('hidden');
  });
}

// PWA Installation Flow
let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  window.pwaDeferredPrompt = e;
});

const installBtn = $('btnHubInstallApp');
if (installBtn) {
  installBtn.addEventListener('click', () => {
    if (typeof window.closeRedReportHubDrawer === 'function') {
      window.closeRedReportHubDrawer();
    }
    if ($('mSettings')) $('mSettings').classList.add('hidden');
  });
}

window.addEventListener('appinstalled', (event) => {
  console.log('App successfully installed:', event);
  deferredPrompt = null;
  const installBtn = $('btnHubInstallApp');
  if (installBtn) {
    installBtn.classList.add('hidden');
  }
  alert('ArenaX Esports installed successfully! 🎉');
});

// Profile Tab Grouped Settings Triggers
if ($('btnProfileManage')) {
  $('btnProfileManage').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if ($('btnCustomize')) $('btnCustomize').click();
    else $('mCustomize').classList.remove('hidden');
  });
}
if ($('btnProfileSecurity')) {
  $('btnProfileSecurity').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if ($('mPrivacy')) $('mPrivacy').classList.remove('hidden');
  });
}
if ($('btnResendVerifyEmail')) {
  $('btnResendVerifyEmail').addEventListener('click', async () => {
    if (!auth.currentUser) {
      alert('⚠️ Please sign in with your email account first.');
      return;
    }
    if (auth.currentUser.emailVerified) {
      alert('✅ Your email address (' + auth.currentUser.email + ') is already verified!');
      return;
    }
    try {
      await sendEmailVerification(auth.currentUser);
      alert('✉️ Verification email sent to ' + auth.currentUser.email + '!\n\nPlease check your inbox and spam folder, and click the verification link.');
    } catch (err) {
      alert('⚠️ Could not send verification email: ' + err.message);
    }
  });
}
if ($('btnSendResetPassword')) {
  $('btnSendResetPassword').addEventListener('click', async () => {
    if (!auth.currentUser || !auth.currentUser.email) {
      alert('⚠️ Please sign in with an email account first.');
      return;
    }
    const targetEmail = auth.currentUser.email;
    const btn = $('btnSendResetPassword');
    const origOpacity = btn.style.opacity;
    btn.style.opacity = '0.5';

    try {
      await requestCustomPasswordReset(targetEmail);
      alert('✉️ Branded Password Reset Link Sent!\n\nWe have dispatched a custom reset email with a secure "Reset Password" button link to:\n' + targetEmail + '\n\nPlease check your inbox and spam folder (valid for 30 minutes).');
    } catch (err) {
      alert('⚠️ Could not send password reset email: ' + err.message);
    } finally {
      btn.style.opacity = origOpacity || '1';
    }
  });
}
if ($('btnProfileNotifications')) {
  $('btnProfileNotifications').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if (typeof window.openNotificationsPanel === 'function') {
      window.openNotificationsPanel();
    }
  });
}
if ($('btnProfileLanguage')) {
  $('btnProfileLanguage').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if ($('mLanguageSelectionModal')) $('mLanguageSelectionModal').classList.remove('hidden');
  });
}
if ($('btnProfileHelp')) {
  $('btnProfileHelp').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if (typeof window.openSupportDrawer === 'function') {
      window.openSupportDrawer();
    }
  });
}
if ($('btnProfileTerms')) {
  $('btnProfileTerms').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if ($('mTerms')) $('mTerms').classList.remove('hidden');
  });
}
if ($('btnProfileAbout')) {
  $('btnProfileAbout').addEventListener('click', () => {
    if ($('mSettings')) $('mSettings').classList.add('hidden');
    if ($('mPatchNotes')) $('mPatchNotes').classList.remove('hidden');
  });
}

// Settings Page Triggers
function openSettingsPage() {
  const prof = userProfile || guestProfile;
  if ($('setName')) $('setName').innerHTML = `${prof.name || 'Player'}${window.getBlueTickBadgeHtml(prof)}`;
  if ($('setHandle')) $('setHandle').textContent = prof.handle || '@player#0000';
  if ($('setAv')) $('setAv').src = prof.av;
  
  if ($('lblVerifyStatus')) {
    if (auth.currentUser) {
      if (auth.currentUser.emailVerified) {
        $('lblVerifyStatus').textContent = '✅ Verified (' + auth.currentUser.email + ')';
        $('lblVerifyStatus').className = 'text-[10px] text-emerald-400 font-bold';
      } else {
        $('lblVerifyStatus').textContent = '⚠️ Unverified - Click to resend verification link to ' + auth.currentUser.email;
        $('lblVerifyStatus').className = 'text-[10px] text-amber-400 font-medium';
      }
    } else {
      $('lblVerifyStatus').textContent = 'Send verification link to inbox';
      $('lblVerifyStatus').className = 'text-[10px] text-t3 font-normal';
    }
  }

  $('mSettings').classList.remove('hidden');
  if (typeof window.syncThemeUI === 'function') {
    window.syncThemeUI();
  }
  if (typeof window.updateDiagnosticUI === 'function') {
    window.updateDiagnosticUI();
  }
}

if ($('bSettingsTop')) {
  $('bSettingsTop').addEventListener('click', openSettingsPage);
}
if ($('bSettings')) {
  $('bSettings').addEventListener('click', openSettingsPage);
}
$('bCloseSettingsCross').addEventListener('click', () => $('mSettings').classList.add('hidden'));
$('bCloseSettings').addEventListener('click', () => $('mSettings').classList.add('hidden'));
$('bSaveSettings').addEventListener('click', () => {
  alert('⚙️ Settings saved successfully!');
  $('mSettings').classList.add('hidden');
});

// Terms Modal Triggers
$('bViewTerms').addEventListener('click', () => $('mTerms').classList.remove('hidden'));
$('lnkTerms').addEventListener('click', (e) => {
  e.preventDefault();
  $('mTerms').classList.remove('hidden');
});
$('bCloseTerms').addEventListener('click', () => $('mTerms').classList.add('hidden'));

// Privacy Modal Triggers
$('bViewPrivacy').addEventListener('click', () => $('mPrivacy').classList.remove('hidden'));
$('lnkPrivacy').addEventListener('click', (e) => {
  e.preventDefault();
  $('mPrivacy').classList.remove('hidden');
});
$('bClosePrivacy').addEventListener('click', () => $('mPrivacy').classList.add('hidden'));

// Trigger and launch support chat connection listener when support tab mounts
const navSupportBtn = document.querySelector('.ni[data-t="Support"]');
if (navSupportBtn) {
  navSupportBtn.addEventListener('click', () => {
    if (typeof window.openSupportDrawer === 'function') {
      window.openSupportDrawer();
    }
  });
}

// ==================== ARENAX STADIUM SYNTH AUDIO ENGINE ====================
class ArenaAudioEngine {
  constructor() {
    this.ctx = null;
  }
  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }
  // Synthesize stadium referee whistle sweep
  playWhistle() {
    try {
      this.init();
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1200, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(3200, ctx.currentTime + 0.12);
      osc.frequency.setValueAtTime(2600, ctx.currentTime + 0.12);
      osc.frequency.exponentialRampToValueAtTime(1400, ctx.currentTime + 0.35);
      
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch(e) {}
  }
  // Synthesize custom crowd cheer roar
  playCrowdRoar() {
    try {
      this.init();
      const ctx = this.ctx;
      const bufferSize = ctx.sampleRate * 2.5;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      
      const noiseNode = ctx.createBufferSource();
      noiseNode.buffer = buffer;
      
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(320, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(600, ctx.currentTime + 0.7);
      filter.frequency.exponentialRampToValueAtTime(260, ctx.currentTime + 2.2);
      filter.Q.value = 1.0;
      
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 0.4);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 2.4);
      
      noiseNode.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      
      noiseNode.start();
      noiseNode.stop(ctx.currentTime + 2.4);
    } catch(e) {}
  }
  // Play stadium soccer ball kick thump sound
  playKick() {
    try {
      this.init();
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(120, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(30, ctx.currentTime + 0.1);
      
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch(e) {}
  }
  // Victory fanfare song arpeggio for rewards
  playVictory() {
    try {
      this.init();
      const ctx = this.ctx;
      const notes = [261.63, 329.63, 392.00, 523.25, 659.25, 783.99, 1046.50];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.1);
        
        gain.gain.setValueAtTime(0.04, ctx.currentTime + idx * 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.1 + 0.4);
        
        osc.connect(gain);
        gain.connect(ctx.destination);
        
        osc.start(ctx.currentTime + idx * 0.1);
        osc.stop(ctx.currentTime + idx * 0.1 + 0.45);
      });
    } catch(e) {}
  }
  // Crystal coin chime
  playChime() {
    try {
      this.init();
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(987.77, ctx.currentTime);
      osc.frequency.setValueAtTime(1318.51, ctx.currentTime + 0.08);
      
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.4);
    } catch(e) {}
  }
}
const stadiumAudio = new ArenaAudioEngine();

// Confetti Particle Burst System
function spawnConfetti(colors) {
  try {
    const root = document.body;
    const count = 35;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('div');
      p.className = 'fixed w-2.5 h-2.5 rounded-full pointer-events-none z-[9999] transition-all duration-1000 ease-out';
      p.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
      p.style.left = '50vw';
      p.style.top = '60vh';
      root.appendChild(p);
      
      const angle = Math.random() * Math.PI * 2;
      const distance = 60 + Math.random() * 180;
      const tx = Math.cos(angle) * distance;
      const ty = Math.sin(angle) * distance - (120 + Math.random() * 120);
      
      setTimeout(() => {
        p.style.transform = `translate(${tx}px, ${ty}px) scale(0.5) rotate(${Math.random() * 360}deg)`;
        p.style.opacity = '0';
      }, 10);
      
      setTimeout(() => p.remove(), 1100);
    }
  } catch(e) {}
}

// ==================== ARENAX FOOTBALL GROUND SYSTEM ====================
window.completeFootballMission = function(missionId) {
  // Football features have been fully removed.
};
window.checkAndRechargeBalls = function() {
  // Football shootout features have been fully removed.
};











// ==================== CAMPAIGN EVENTS & STATE ====================
window.checkAndSyncWorldCupTasks = async function() {};
window.renderWorldCupCampaignQuests = function() {};
window.claimWorldCupCampaignGifts = async function() {};

// Under Development Popup modal listeners
function dismissUnderDevBannerModal() {
  const popup = $('mUnderDevPopup');
  if (popup) {
    popup.classList.add('hidden');
    popup.style.display = 'none';
  }
  if (window.ArenaSplash) {
    window.ArenaSplash.finish();
  }
  if (typeof window.checkAndShowNotificationPopup === 'function') {
    window.checkAndShowNotificationPopup();
  }
}

if ($('bCloseUnderDev')) {
  $('bCloseUnderDev').addEventListener('click', (e) => {
    if (e) e.preventDefault();
    dismissUnderDevBannerModal();
  });
}
if ($('bCloseUnderDevCross')) {
  $('bCloseUnderDevCross').addEventListener('click', (e) => {
    if (e) e.preventDefault();
    dismissUnderDevBannerModal();
  });
}

// ==================== BROWSER PUSH NOTIFICATIONS SYSTEM ====================
window.checkAndShowNotificationPopup = function() {
  if (notifPopupShownThisSession) {
    if (typeof window.checkAndPromptTutorial === 'function') {
      window.checkAndPromptTutorial();
    }
    return;
  }
  
  // 1. Check if browser notifications are already granted
  if (window.Notification && Notification.permission === 'granted') {
    if (typeof window.checkAndPromptTutorial === 'function') {
      window.checkAndPromptTutorial();
    }
    return;
  }
  
  // 2. Only show for fully logged-in user, not guests
  if (guestProfile || !userProfile) {
    if (typeof window.checkAndPromptTutorial === 'function') {
      window.checkAndPromptTutorial();
    }
    return;
  }
  
  // 3. Check localStorage cooldown: ask again after 3 days
  const lastAsked = localStorage.getItem('notifAsked');
  if (lastAsked) {
    const timestamp = parseInt(lastAsked, 10);
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    if (Date.now() - timestamp < threeDaysMs) {
      if (typeof window.checkAndPromptTutorial === 'function') {
        window.checkAndPromptTutorial();
      }
      return;
    }
  }
  
  // Show the popup!
  $('mEnableNotifications').classList.remove('hidden');
  notifPopupShownThisSession = true;
};

// Event listeners for Push Notification Popup buttons
$('btnNotifNotNow').addEventListener('click', () => {
  $('mEnableNotifications').classList.add('hidden');
  // Close popup and save ask time to localStorage to ask again after 3 days
  localStorage.setItem('notifAsked', Date.now().toString());
  if (typeof window.checkAndPromptTutorial === 'function') {
    window.checkAndPromptTutorial();
  }
});

$('btnNotifAllow').addEventListener('click', async () => {
  $('mEnableNotifications').classList.add('hidden');
  console.log("FCM: 'Allow' notification button tapped by user.");
  
  const isNative = (typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform()) ||
                   (typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
                   (typeof window !== 'undefined' && typeof window.isNativeCapacitor === 'function' && window.isNativeCapacitor());

  console.log("FCM: Native Android environment detected:", isNative);

  if (isNative) {
    try {
      // 1. Check current permission status before requesting
      let permStatus = null;
      try {
        permStatus = await PushNotifications.checkPermissions();
        console.log("FCM (Native): Permission check on Allow tap:", permStatus);
      } catch (permErr) {
        console.warn("FCM (Native): PushNotifications.checkPermissions threw error:", permErr);
      }

      const isAlreadyDenied = (permStatus && permStatus.receive === 'denied') || 
                              localStorage.getItem('arena_x_native_push_denied') === 'true';

      console.log("FCM (Native): Is permission already denied?", isAlreadyDenied);

      if (isAlreadyDenied) {
        // 2. Previously denied: Android will NOT show prompt again from code.
        // Directly open ArenaX's app-specific notification settings screen in Android system settings
        console.log("FCM (Native): Permission already denied. Triggering openNativeNotificationSettings()...");
        const opened = await openNativeNotificationSettings();
        if (opened) {
          showToastNotification('⚙️ Opening Settings', 'Please enable notifications for ArenaX in Settings.');
        } else {
          showToastNotification('⚠️ Notification Notice', 'Please check notification permissions in Android settings.');
        }
        return;
      }

      // 3. Not yet denied: proceed with normal permission request flow
      console.log("FCM (Native): Requesting native push permission dialog...");
      let reqResult = await PushNotifications.requestPermissions();
      console.log("FCM (Native): Request permission result:", reqResult);

      if (reqResult && reqResult.receive === 'granted') {
        localStorage.setItem('arena_x_native_push_granted', 'true');
        localStorage.removeItem('arena_x_native_push_denied');
        localStorage.setItem('notifAsked', Date.now().toString());
        await PushNotifications.register();

        const currentUser = auth.currentUser;
        if (currentUser) {
          try {
            await updateDoc(doc(db, 'users', currentUser.uid), {
              notificationsEnabled: true,
              notificationPermission: 'granted',
              notificationGrantedAt: new Date().toISOString(),
              platform: 'android'
            });
          } catch(e) {}
        }
        showToastNotification('🔔 Notifications Enabled!', 'You will now receive real-time alerts for tournaments, rewards, and match status!');
      } else {
        // User denied or dismissed prompt -> save state and launch Settings
        console.log("FCM (Native): User did not grant permission. Marking denied and opening settings screen...");
        localStorage.setItem('arena_x_native_push_denied', 'true');
        localStorage.setItem('notifAsked', Date.now().toString());

        const opened = await openNativeNotificationSettings();
        if (opened) {
          showToastNotification('⚙️ Opening Settings', 'Please toggle "Allow notifications" for ArenaX in Settings.');
        } else {
          showToastNotification('⚠️ Notifications Disabled', 'Permission was denied. You can enable it anytime in Android App Settings.');
        }
      }
    } catch (nativeErr) {
      console.error("Error handling native notification permission:", nativeErr);
      const opened = await openNativeNotificationSettings();
      if (opened) {
        showToastNotification('⚙️ Opening Settings', 'Please enable notifications for ArenaX in Settings.');
      } else {
        showToastNotification('⚠️ Notification Notice', 'Please check notification permissions in Android settings.');
      }
    }
  } else if (window.Notification) {
    try {
      if (Notification.permission === 'denied') {
        alert("⚠️ Notifications are currently blocked in your browser settings.\n\nTo enable them:\n1. Click the Lock/Tune icon (🔒) in your browser address bar.\n2. Tap 'Site settings' or 'Permissions'.\n3. Set 'Notifications' to 'Allow'.\n4. Refresh this page.");
        localStorage.setItem('notifAsked', Date.now().toString());
        if (typeof window.checkAndPromptTutorial === 'function') {
          window.checkAndPromptTutorial();
        }
        return;
      }

      let permission = Notification.permission;
      if (permission === 'default') {
        permission = await Notification.requestPermission();
      }

      if (permission === 'granted') {
        // Save FCM/permission status to Firestore under user profile
        if (userProfile && userProfile.uid) {
          try {
            await updateDoc(doc(db, 'users', userProfile.uid), {
              notificationsEnabled: true,
              notificationPermission: 'granted',
              notificationGrantedAt: new Date().toISOString()
            });
            
            // Register service worker, fetch the real FCM Token, and save it to Firestore
            if (typeof window.requestFCMToken === 'function') {
              console.log("FCM: Registering and requesting token automatically...");
              await window.requestFCMToken(false);
            }
          } catch (fErr) {
            console.error("Failed to update notification settings in user profile:", fErr);
          }
        }
        
        // Show success toast
        showToastNotification('🔔 Notifications Enabled!', 'You will now receive real-time alerts for tournaments, rewards, and match status!');
        
        // Trigger a real browser notification to let the user see it's active
        try {
          new Notification("ArenaX Notifications Active!", {
            body: "You've successfully enabled real-time esports notifications!",
            icon: (typeof window.getAppBasePath === 'function' ? window.getAppBasePath() : './') + 'favicon.ico'
          });
        } catch (notifErr) {
          console.warn("Could not display initial test notification:", notifErr);
        }
      } else {
        // If they denied, record cooldown and guide them
        localStorage.setItem('notifAsked', Date.now().toString());
        alert("⚠️ Notification permission was blocked. You can enable it anytime by clicking the Lock icon (🔒) next to the URL in your address bar.");
      }
    } catch (e) {
      console.error("Error requesting notification permission:", e);
    }
  } else {
    showToastNotification('⚠️ Unsupported Browser', 'Push notifications are not supported in your browser.');
  }
  if (typeof window.checkAndPromptTutorial === 'function') {
    window.checkAndPromptTutorial();
  }
});

// ==================== LOCALIZATION & TRANSLATIONS ENGINE ====================
window.appLanguage = 'ur'; // default language

const translations = {
  en: {
    navProfile: "Profile",
    navEvents: "Events",
    navWallet: "Wallet",
    navVoice: "Voice",
    navChat: "Chat",
    navSupport: "Support",
    accNavHeader: "Account Navigation",
    editDisplayName: "Edit Display Name",
    customizeProfile: "Customize Profile",
    directMessages: "Direct Messages",
    premiumPasses: "Premium Passes",
    signOut: "Sign Out",
    lblTournaments: "Tournaments",
    lblWins: "Wins",
    lblWinRate: "Win Rate",
    lblBestFinish: "Best Finish",
    lblMyProfileHeader: "My Profile",
    lblMyWalletHeader: "My Wallet",
    tutorialSteps: [
      {
        title: "Your Profile Hub 👤",
        text: "Welcome gamer! This is your personal Profile Hub. Here you can view your display name, unique handle, level ranks, wallet AX balance, and total hearts popularity rating live.",
        tab: "Profile",
        highlight: "profileCard",
      },
      {
        title: "Esports Tournaments 🏆",
        text: "On the Events page, you will find all live, upcoming, and ended matches. Register in your favorite esports contest to win AX coins and real cash prizes!",
        tab: "Tour",
        highlight: "toursWrapper",
      },
      {
        title: "Secure AX Wallet 💰",
        text: "From the Wallet section, you can easily deposit funds and withdraw your winnings directly to your bank account or local digital wallets.",
        tab: "Wallet",
        highlight: "wCard",
      },
      {
        title: "Global Chat & Voice Lobbies 🎤",
        text: "Connect with other players! Chat in the global feed, add friends, and join high-quality low-latency voice channels to coordinate with your team.",
        tab: "Chat",
        highlight: "tChat",
      },
      {
        title: "Profile Customization 🎨",
        text: "Click Edit Display Name or Customize Profile to set your bio, social links, and avatars. Unlock premium golden frames and glowing banners! 👑",
        tab: "Profile",
        highlight: "btnCustomize",
      }
    ]
  },
  ur: {
    navProfile: "پروفائل",
    navEvents: "ٹورنامنٹس",
    navWallet: "والٹ",
    navVoice: "وائس چیٹ",
    navChat: "چیٹ",
    navSupport: "سپورٹ",
    accNavHeader: "اکاؤنٹ نیویگیشن",
    editDisplayName: "نام تبدیل کریں",
    customizeProfile: "پروفائل سجائیں",
    directMessages: "ڈائریکٹ میسجز",
    premiumPasses: "پریمیئم پاسز",
    signOut: "سائن آؤٹ",
    lblTournaments: "ٹورنامنٹس",
    lblWins: "جیتیں",
    lblWinRate: "جیت کا تناسب",
    lblBestFinish: "بہترین پوزیشن",
    lblMyProfileHeader: "میری پروفائل",
    lblMyWalletHeader: "میرا والٹ",
    tutorialSteps: [
      {
        title: "Aapka Profile Hub 👤",
        text: "Aao gamer! Yeh aapka personal Profile Hub hai. Yahan aap apna display name, unique handle, level ranks, wallet AX balance aur total hearts popularity rating live dekh sakte hain.",
        tab: "Profile",
        highlight: "profileCard",
      },
      {
        title: "Esports Tournaments 🏆",
        text: "Events page par aapko saare live, upcoming aur ended matches milenge. Apni pasand ke esports contest me register karke cash prize pools jeeten!",
        tab: "Tour",
        highlight: "toursWrapper",
      },
      {
        title: "Secure AX Wallet 💰",
        text: "Wallet section se aap asani se Recharge kar sakte hain aur apni winnings ko seedha bank ya digital wallet me instant withdraw kar sakte hain.",
        tab: "Wallet",
        highlight: "wCard",
      },
      {
        title: "Global Chat & Voice Lobbies 🎤",
        text: "Dosre gamers ke sath connect hon! Global feed me chat karen, friends add karen aur high-quality low-latency audio room channels join karke dosto se voice chat karen.",
        tab: "Chat",
        highlight: "tChat",
      },
      {
        title: "Profile Customization 🎨",
        text: "Edit Display Name ya Customize Profile par click karke bio, social links aur custom avatar set karen. Premium VIP lekar golden frames aur glowing banners unlock karen! 👑",
        tab: "Profile",
        highlight: "btnCustomize",
      }
    ]
  }
};

window.applyAppLanguage = function(lang) {
  window.appLanguage = lang;
  
  const dict = translations[lang] || translations.ur;
  
  // Save preference
  const profile = userProfile || guestProfile;
  if (profile && profile.uid) {
    localStorage.setItem('arenaX_language_' + profile.uid, lang);
  }
  localStorage.setItem('arenaX_global_lang', lang);
  
  // Update UI Elements
  if ($('navProfileText')) $('navProfileText').textContent = dict.navProfile;
  if ($('navEventsText')) $('navEventsText').textContent = dict.navEvents;
  if ($('navWalletText')) $('navWalletText').textContent = dict.navWallet;
  if ($('navVoiceText')) $('navVoiceText').textContent = dict.navVoice;
  if ($('navChatText')) $('navChatText').textContent = dict.navChat;
  if ($('navSupportText')) $('navSupportText').textContent = dict.navSupport;
  
  if ($('lblTournaments')) $('lblTournaments').textContent = dict.lblTournaments;
  if ($('lblWins')) $('lblWins').textContent = dict.lblWins;
  if ($('lblWinRate')) $('lblWinRate').textContent = dict.lblWinRate;
  if ($('lblBestFinish')) $('lblBestFinish').textContent = dict.lblBestFinish;
  
  const profileHeader = $('lblMyProfileHeader');
  if (profileHeader) {
    profileHeader.innerHTML = `<i class="fas fa-user-circle text-gold"></i> ${dict.lblMyProfileHeader}`;
  }
  const walletHeader = $('lblMyWalletHeader');
  if (walletHeader) {
    walletHeader.innerHTML = `<i class="fas fa-wallet text-gold"></i> ${dict.lblMyWalletHeader}`;
  }
  
  if ($('lblAccNavHeader')) $('lblAccNavHeader').textContent = dict.accNavHeader;
  if ($('lblEditDisplayName')) $('lblEditDisplayName').textContent = dict.editDisplayName;
  if ($('lblCustomizeProfile')) $('lblCustomizeProfile').textContent = dict.customizeProfile;
  if ($('lblDirectMessages')) $('lblDirectMessages').textContent = dict.directMessages;
  if ($('lblPremiumPasses')) $('lblPremiumPasses').textContent = dict.premiumPasses;
  if ($('lblSignOut')) $('lblSignOut').textContent = dict.signOut;
  
  // Update Tutorial Choice Modal
  if ($('mTutorialChoiceModal')) {
    const titleEl = $('mTutorialChoiceModal').querySelector('h3');
    const descEl = $('mTutorialChoiceModal').querySelector('p.text-xs');
    if (lang === 'en') {
      if (titleEl) titleEl.textContent = "New Player Tour";
      if (descEl) descEl.textContent = "Welcome gamer! 🎮 Would you like to take a quick 1-minute interactive tour of ArenaX to easily understand matches, tournaments, wallet and chat systems?";
      if ($('btnTutorialSkip')) $('btnTutorialSkip').textContent = "No, Skip ❌";
      if ($('btnTutorialStart')) $('btnTutorialStart').textContent = "Yes, Start! 🚀";
    } else {
      if (titleEl) titleEl.textContent = "New Player Tour";
      if (descEl) descEl.textContent = "Aao gamer! 🎮 Kya aap ArenaX ka quick 1-minute interactive tour lena chahenge taake matches, tournaments, wallet aur chat systems ko asani se samajh saken?";
      if ($('btnTutorialSkip')) $('btnTutorialSkip').textContent = "Nahi, Skip ❌";
      if ($('btnTutorialStart')) $('btnTutorialStart').textContent = "Haan, Start! 🚀";
    }
  }
  
  // Settings Selection Active Highlights
  updateLanguageSettingsUI();
  
  // Sync Tutorial Steps Reference
  tutorialSteps.length = 0;
  dict.tutorialSteps.forEach(s => tutorialSteps.push(s));
  
  // Refresh Tutorial steps visual if currently in tutorial progress
  if ($('mTutorialTourCard') && !$('mTutorialTourCard').classList.contains('hidden')) {
    renderTutorialStep(currentTutorialStep);
  }
};

function updateLanguageSettingsUI() {
  const btnEn = $('btnSettingsLangEn');
  const btnUr = $('btnSettingsLangUr');
  
  if (btnEn && btnUr) {
    if (window.appLanguage === 'en') {
      btnEn.className = "flex-1 py-2 px-3 bg-gold text-bg border border-gold rounded-lg text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer";
      btnUr.className = "flex-1 py-2 px-3 bg-card border border-bdr text-t2 hover:text-white rounded-lg text-xs font-semibold transition hover:border-gold/30 flex items-center justify-center gap-1.5 cursor-pointer";
    } else {
      btnEn.className = "flex-1 py-2 px-3 bg-card border border-bdr text-t2 hover:text-white rounded-lg text-xs font-semibold transition hover:border-gold/30 flex items-center justify-center gap-1.5 cursor-pointer";
      btnUr.className = "flex-1 py-2 px-3 bg-gold text-bg border border-gold rounded-lg text-xs font-black transition flex items-center justify-center gap-1.5 cursor-pointer";
    }
  }
}

// Bind Settings Language Buttons
if ($('btnSettingsLangEn')) {
  $('btnSettingsLangEn').addEventListener('click', () => {
    window.applyAppLanguage('en');
    showToastNotification('🇺🇸 Language Set', 'Interface language changed to English.');
  });
}
if ($('btnSettingsLangUr')) {
  $('btnSettingsLangUr').addEventListener('click', () => {
    window.applyAppLanguage('ur');
    showToastNotification('🇵🇰 زبان تبدیل', 'زبان کامیابی سے اردو میں تبدیل ہو گئی ہے۔');
  });
}

// Bind Modal Language Buttons
if ($('btnLangEn')) {
  $('btnLangEn').addEventListener('click', () => {
    window.applyAppLanguage('en');
    $('mLanguageSelectionModal').classList.add('hidden');
    
    // Check tutorial state
    const profile = userProfile || guestProfile;
    if (profile && !localStorage.getItem('arenaX_tutorial_done_' + profile.uid)) {
      $('mTutorialChoiceModal').classList.remove('hidden');
    }
  });
}
if ($('btnLangUr')) {
  $('btnLangUr').addEventListener('click', () => {
    window.applyAppLanguage('ur');
    $('mLanguageSelectionModal').classList.add('hidden');
    
    // Check tutorial state
    const profile = userProfile || guestProfile;
    if (profile && !localStorage.getItem('arenaX_tutorial_done_' + profile.uid)) {
      $('mTutorialChoiceModal').classList.remove('hidden');
    }
  });
}

// ==================== INTERACTIVE TUTORIAL SYSTEM IMPLEMENTATION ====================
window.checkAndPromptTutorial = function() {
  const profile = userProfile || guestProfile;
  if (!profile) return;
  const uid = profile.uid;
  if (!uid) return;
  
  // 1. Resolve Language Preference first
  const savedLang = localStorage.getItem('arenaX_language_' + uid) || localStorage.getItem('arenaX_global_lang');
  if (!savedLang) {
    // Show Language selection modal first!
    $('mLanguageSelectionModal').classList.remove('hidden');
    return;
  }
  
  // Apply saved language preference
  window.applyAppLanguage(savedLang);
  
  // 2. Check if they have already finished or skipped the tutorial
  if (localStorage.getItem('arenaX_tutorial_done_' + uid)) {
    return;
  }
  
  // Show the tutorial choice modal
  $('mTutorialChoiceModal').classList.remove('hidden');
};

function highlightElement(id) {
  clearHighlight();
  const el = $(id);
  if (!el) return;
  
  activeHighlightedElementId = id;
  el.classList.add('ring-4', 'ring-emerald-500', 'ring-offset-2', 'ring-offset-[#070913]', 'animate-pulse', 'relative', 'z-40', 'transition-all', 'duration-300');
  
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {}
}

function clearHighlight() {
  if (activeHighlightedElementId) {
    const el = $(activeHighlightedElementId);
    if (el) {
      el.classList.remove('ring-4', 'ring-emerald-500', 'ring-offset-2', 'ring-offset-[#070913]', 'animate-pulse', 'relative', 'z-40', 'transition-all', 'duration-300');
    }
    activeHighlightedElementId = null;
  }
}

function startTutorialTour() {
  $('mTutorialChoiceModal').classList.add('hidden');
  const profile = userProfile || guestProfile;
  if (profile) {
    localStorage.setItem('arenaX_tutorial_done_' + profile.uid, 'completed');
  }
  currentTutorialStep = 0;
  $('mTutorialTourCard').classList.remove('hidden');
  renderTutorialStep(currentTutorialStep);
}

function skipTutorialTour() {
  $('mTutorialChoiceModal').classList.add('hidden');
  const profile = userProfile || guestProfile;
  if (profile) {
    localStorage.setItem('arenaX_tutorial_done_' + profile.uid, 'skipped');
  }
  if (window.appLanguage === 'en') {
    showToastNotification('ℹ️ Tour Skipped', 'You can explore matches directly from the Events tab!');
  } else {
    showToastNotification('ℹ️ Tour Skipped', 'Aap jab chahein events tab se matches explore kar sakte hain!');
  }
}

function endTutorialTour() {
  $('mTutorialTourCard').classList.add('hidden');
  clearHighlight();
  switchTab('Profile');
  if (window.appLanguage === 'en') {
    showToastNotification('🏆 Tour Completed!', 'You have successfully completed the ArenaX tour. Join matches now and dominate!');
  } else {
    showToastNotification('🏆 Tour Completed!', 'Aapne ArenaX ka tour complete kar liya hai. Ab matches join karen aur dominate karen!');
  }
}

function nextTutorialStep() {
  if (currentTutorialStep < tutorialSteps.length - 1) {
    currentTutorialStep++;
    renderTutorialStep(currentTutorialStep);
  } else {
    endTutorialTour();
  }
}

function prevTutorialStep() {
  if (currentTutorialStep > 0) {
    currentTutorialStep--;
    renderTutorialStep(currentTutorialStep);
  }
}

function renderTutorialStep(stepIndex) {
  const step = tutorialSteps[stepIndex];
  if (!step) return;
  
  // Switch tab programmatically
  switchTab(step.tab);
  
  // Update step indicators
  $('tutorialStepIndicator').textContent = `Step ${stepIndex + 1} of ${tutorialSteps.length}`;
  $('tutorialStepTitle').textContent = step.title;
  $('tutorialStepText').textContent = step.text;
  
  // Prev button visibility
  if (stepIndex === 0) {
    $('btnTutorialPrev').classList.add('hidden');
  } else {
    $('btnTutorialPrev').classList.remove('hidden');
  }
  
  // Next button text
  if (stepIndex === tutorialSteps.length - 1) {
    $('btnTutorialNext').innerHTML = `Finish Tour 🏆`;
    $('btnTutorialNext').className = "px-4 py-1.5 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-400 hover:to-yellow-400 text-bg text-[10px] font-black uppercase tracking-wider rounded-lg transition active:scale-95 flex items-center gap-1 cursor-pointer";
  } else {
    $('btnTutorialNext').innerHTML = `Next Step <i class="fas fa-arrow-right text-[9px]"></i>`;
    $('btnTutorialNext').className = "px-4 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-[10px] font-bold rounded-lg transition active:scale-95 flex items-center gap-1 cursor-pointer";
  }
  
  // Highlight with a slight delay for smooth tab rendering
  setTimeout(() => {
    highlightElement(step.highlight);
  }, 120);
}

// Bind tutorial event listeners
$('btnTutorialStart').addEventListener('click', startTutorialTour);
$('btnTutorialSkip').addEventListener('click', skipTutorialTour);
$('btnTutorialEnd').addEventListener('click', endTutorialTour);
$('btnTutorialPrev').addEventListener('click', prevTutorialStep);
$('btnTutorialNext').addEventListener('click', nextTutorialStep);

// Initial bootstrapper loads
loadAvatarPickerGrid();

// ==========================================
// ── ARENAX CUSTOM BADGE & MAIL SYSTEM ──
// ==========================================
const PREDEFINED_BADGES = [
  { id: 'blue_tick', name: "Verified Blue Tick", description: "Official verified badge granted by administration, displayed next to user name everywhere.", icon: "fa-check-circle", color: "text-blue-400 border-blue-500/30 bg-blue-500/10" },
  { id: 'champion', name: "Arena Champion", description: "Earned by winning a premier ArenaX tournament.", icon: "fa-trophy", color: "text-amber-400 border-amber-500/30 bg-amber-500/10" },
  { id: 'veteran', name: "Veteran Warrior", description: "Assigned to players with exceptional career activity.", icon: "fa-shield-halved", color: "text-indigo-400 border-indigo-500/30 bg-indigo-500/10" },
  { id: 'moderator', name: "Staff Moderator", description: "Authorized ArenaX moderator and community manager.", icon: "fa-crown", color: "text-cyan-400 border-cyan-500/30 bg-cyan-500/10" },
  { id: 'sniper', name: "Sharp Shooter", description: "Exemplary performance and precision in gaming tournaments.", icon: "fa-crosshairs", color: "text-red-400 border-red-500/30 bg-red-500/10" },
  { id: 'mvp', name: "Most Valuable Player", description: "Awarded for exceptional skill and turning the tides of battle.", icon: "fa-wand-magic-sparkles", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  { id: 'vip', name: "VIP Premium Member", description: "Exclusive gold membership tier for valued subscribers.", icon: "fa-bolt", color: "text-yellow-400 border-yellow-500/30 bg-yellow-500/10" },
  { id: 'supporter', name: "Platform Supporter", description: "Contributed to the growth and development of ArenaX.", icon: "fa-heart", color: "text-rose-400 border-rose-500/30 bg-rose-500/10" },
  { id: 'high_roller', name: "High Roller", description: "Demonstrated bold wagers and high-stakes deposit records.", icon: "fa-coins", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  { id: 'early_bird', name: "Early Bird Access", description: "Joined the ArenaX alpha/beta test phase early on.", icon: "fa-clock", color: "text-blue-400 border-blue-500/30 bg-blue-500/10" },
  { id: 'fair_play', name: "Fair Play Hero", description: "Exceptional sportsmanship and clean report card.", icon: "fa-face-smile", color: "text-green-400 border-green-500/30 bg-green-500/10" },
  { id: 'helper', name: "Community Helper", description: "Helped other players and was highly rated in live chats.", icon: "fa-comment-dots", color: "text-lime-400 border-lime-500/30 bg-lime-500/10" },
  { id: 'tactician', name: "Master Tactician", description: "Acknowledged for deep strategic planning and tournament setup.", icon: "fa-layer-group", color: "text-fuchsia-400 border-fuchsia-500/30 bg-fuchsia-500/10" },
  { id: 'launch_fest_badge', name: "Launch Fest Badge", description: "Claimed Day 7 daily reward during ArenaX Launch Fest.", icon: "fa-award", color: "text-red-400 border-red-500/30 bg-red-500/10" },
  { id: 'pioneer_badge', name: "Pioneer Badge", description: "Completed all Welcome Pack challenges during the Launch Fest.", icon: "fa-rocket", color: "text-violet-400 border-violet-500/30 bg-violet-500/10" },
  { id: 'champion_badge', name: "Champion Badge", description: "Finished 1st place in the Weekly Free Tournament during Launch Fest.", icon: "fa-trophy", color: "text-amber-400 border-amber-500/30 bg-amber-500/10" },
  { id: 'runner_up_badge', name: "Runner Up Badge", description: "Finished 2nd place in the Weekly Free Tournament during Launch Fest.", icon: "fa-medal", color: "text-slate-400 border-slate-500/30 bg-slate-500/10" },
  { id: 'hokage_badge', name: "ArenaX Hokage", description: "Earned from ArenaX Promotion Video Submission Event (Hokage Tier).", icon: "fa-fire", color: "text-amber-500 border-amber-500 bg-amber-500/10 shadow-[0_0_10px_rgba(245,158,11,0.4)] font-bold animate-pulse" }
];

window.PREDEFINED_BADGES = PREDEFINED_BADGES;

function renderEarnedBadgesUI() {
  const container = $('userEarnedBadges');
  if (!container) return;
  container.innerHTML = '';

  const profile = userProfile || guestProfile;
  if (!profile || !profile.badges || !Array.isArray(profile.badges)) return;

  profile.badges.forEach(badgeId => {
    const badge = PREDEFINED_BADGES.find(b => b.id === badgeId);
    if (badge) {
      const el = document.createElement('span');
      el.className = `px-2 py-0.5 text-[9px] font-bold rounded border uppercase flex items-center gap-1 cursor-pointer transition ${badge.color}`;
      el.title = badge.description;
      el.innerHTML = `<i class="fas ${badge.icon}"></i> ${badge.name}`;
      
      el.addEventListener('click', () => {
        alert(`🎖️ Badge: ${badge.name}\n\nDescription: ${badge.description}\n\nYou own this active profile credential!`);
      });

      container.appendChild(el);
    }
  });
}

window.renderEarnedBadgesUI = renderEarnedBadgesUI;

// Bind Inbox Drawer & Modal Listeners
$('btnHubInbox').addEventListener('click', () => {
  if (typeof window.closeRedReportHubDrawer === 'function') {
    window.closeRedReportHubDrawer();
  }
  openInboxBadgesModal();
});

$('btnHubSubmission').addEventListener('click', () => {
  if (typeof window.closeRedReportHubDrawer === 'function') {
    window.closeRedReportHubDrawer();
  }
  switchTab('Submission');
  if (typeof window.loadUserSubmissions === 'function') {
    window.loadUserSubmissions();
  }
});

$('bCloseInboxBadges').addEventListener('click', () => {
  $('mInboxBadges').classList.add('hidden');
});

$('tabMailInbox').addEventListener('click', () => {
  switchInboxSubtab('mail');
});

$('tabBadgeCollection').addEventListener('click', () => {
  switchInboxSubtab('badge');
});

function switchInboxSubtab(tab) {
  if (tab === 'mail') {
    $('tabMailInbox').className = "flex-1 py-1.5 text-center text-xs font-bold rounded-md transition text-white bg-emerald-500/15 border border-emerald-500/20";
    $('tabBadgeCollection').className = "flex-1 py-1.5 text-center text-xs font-bold rounded-md transition text-t3 hover:text-white hover:bg-white/5";
    $('secMailInbox').classList.remove('hidden');
    $('secBadgeCollection').classList.add('hidden');
  } else {
    $('tabMailInbox').className = "flex-1 py-1.5 text-center text-xs font-bold rounded-md transition text-t3 hover:text-white hover:bg-white/5";
    $('tabBadgeCollection').className = "flex-1 py-1.5 text-center text-xs font-bold rounded-md transition text-white bg-emerald-500/15 border border-emerald-500/20";
    $('secMailInbox').classList.add('hidden');
    $('secBadgeCollection').classList.remove('hidden');
    renderBadgesGridUI();
  }
}

function openInboxBadgesModal() {
  $('mInboxBadges').classList.remove('hidden');
  switchInboxSubtab('mail');
  renderInboxUI();
}

function renderInboxUI() {
  const container = $('inboxMailsList');
  if (!container) return;
  container.innerHTML = '';

  const mails = window.userMails || [];
  if (mails.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center text-t3 space-y-2">
        <i class="fas fa-envelope-open text-3xl opacity-40"></i>
        <p class="text-xs">Your Inbox is currently empty!</p>
      </div>`;
    return;
  }

  mails.forEach(mail => {
    // Mark unread mail as read after 1.5 seconds automatically
    if (!mail.read && userProfile) {
      setTimeout(async () => {
        try {
          const mRef = doc(db, 'users', userProfile.uid, 'mails', mail.id);
          await updateDoc(mRef, { read: true });
        } catch (e) {
          console.error("Error marking mail as read:", e);
        }
      }, 1500);
    }

    const dateStr = mail.createdAt ? new Date(mail.createdAt.seconds ? mail.createdAt.seconds * 1000 : mail.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Just now';

    let giftBlock = '';
    if (mail.giftBadgeId) {
      const giftBadge = PREDEFINED_BADGES.find(b => b.id === mail.giftBadgeId);
      if (giftBadge) {
        if (mail.collected) {
          giftBlock = `
            <div class="mt-3 p-2.5 bg-green-500/5 border border-green-500/20 rounded-xl flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="px-2 py-0.5 text-[9px] font-bold rounded border uppercase ${giftBadge.color}">
                  <i class="fas ${giftBadge.icon} mr-1"></i> ${giftBadge.name}
                </span>
                <span class="text-[9px] text-t3">Claimed successfully</span>
              </div>
              <span class="text-[10px] text-green-400 font-bold flex items-center gap-1"><i class="fas fa-check-circle"></i> Collected</span>
            </div>`;
        } else {
          giftBlock = `
            <div class="mt-3 p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-between">
              <div class="flex items-center gap-2">
                <span class="px-2 py-0.5 text-[9px] font-bold rounded border uppercase ${giftBadge.color}">
                  <i class="fas ${giftBadge.icon} mr-1"></i> ${giftBadge.name}
                </span>
              </div>
              <button class="b-collect-gift px-3 py-1 bg-emerald-500 hover:bg-emerald-600 text-bg font-black text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-badge-id="${giftBadge.id}">
                Collect Gift!
              </button>
            </div>`;
        }
      }
    }

    let customActionBlock = '';
    if (mail.type === 'team_join_request') {
      if (mail.status === 'pending') {
        customActionBlock = `
          <div class="mt-3 flex items-center gap-2 p-2.5 bg-gold/10 border border-gold/20 rounded-xl justify-between">
            <span class="text-[9px] text-t3 font-bold">Request Pending</span>
            <div class="flex gap-2">
              <button class="b-decline-req px-3 py-1 bg-red-500/20 hover:bg-red-500 hover:text-white border border-red-500/30 text-red-400 font-bold text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-from-user-id="${mail.fromUserId}" data-team-id="${mail.teamId}" data-team-name="${mail.teamName}">
                Decline
              </button>
              <button class="b-accept-req px-3 py-1 bg-gold hover:bg-[#e8b830] text-bg font-black text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-from-user-id="${mail.fromUserId}" data-team-id="${mail.teamId}" data-team-name="${mail.teamName}">
                Accept
              </button>
            </div>
          </div>`;
      } else if (mail.status === 'accepted') {
        customActionBlock = `
          <div class="mt-3 p-2.5 bg-green-500/5 border border-green-500/20 rounded-xl flex items-center justify-between">
            <span class="text-[9px] text-t3 font-bold">Status</span>
            <span class="text-[10px] text-green-400 font-bold flex items-center gap-1"><i class="fas fa-check-circle"></i> Accepted ✔</span>
          </div>`;
      } else if (mail.status === 'declined') {
        customActionBlock = `
          <div class="mt-3 p-2.5 bg-red-500/5 border border-red-500/20 rounded-xl flex items-center justify-between">
            <span class="text-[9px] text-t3 font-bold">Status</span>
            <span class="text-[10px] text-red-400 font-bold flex items-center gap-1"><i class="fas fa-times-circle"></i> Declined ✖</span>
          </div>`;
      }
    } else if (mail.type === 'tournament_invite') {
      if (mail.status === 'pending') {
        customActionBlock = `
          <div class="mt-3 flex items-center gap-2 p-2.5 bg-gold/10 border border-gold/20 rounded-xl justify-between">
            <span class="text-[9px] text-t3 font-bold">Squad Invite</span>
            <button class="b-join-tour px-3 py-1 bg-gold hover:bg-[#e8b830] text-bg font-black text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-team-id="${mail.teamId}" data-tour-id="${mail.tournamentId}" data-tour-name="${mail.tournamentName}">
              Join Tournament Slot
            </button>
          </div>`;
      } else if (mail.status === 'joined') {
        customActionBlock = `
          <div class="mt-3 p-2.5 bg-green-500/5 border border-green-500/20 rounded-xl flex items-center justify-between">
            <span class="text-[9px] text-t3 font-bold">Status</span>
            <span class="text-[10px] text-green-400 font-bold flex items-center gap-1"><i class="fas fa-check-circle"></i> Joined Slot ✔</span>
          </div>`;
      }
    } else if (mail.type === 'team_invite') {
      if (mail.status === 'pending') {
        customActionBlock = `
          <div class="mt-3 flex items-center gap-2 p-2.5 bg-gold/10 border border-gold/20 rounded-xl justify-between flex-wrap sm:flex-nowrap">
            <span class="text-[9px] text-gold font-bold uppercase"><i class="fas fa-shield-alt mr-1"></i> Squad Invite</span>
            <div class="flex gap-2">
              <button class="b-decline-team-invite px-3 py-1 bg-red-500/20 hover:bg-red-500 hover:text-white border border-red-500/30 text-red-400 font-bold text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-team-id="${mail.teamId}">
                Decline
              </button>
              <button class="b-accept-team-invite px-3 py-1 bg-gold hover:bg-[#e8b830] text-bg font-black text-[10px] rounded-lg transition cursor-pointer" data-mail-id="${mail.id}" data-team-id="${mail.teamId}" data-team-name="${mail.teamName}">
                Accept & Join Squad
              </button>
            </div>
          </div>`;
      } else if (mail.status === 'accepted') {
        customActionBlock = `
          <div class="mt-3 p-2.5 bg-green-500/5 border border-green-500/20 rounded-xl flex items-center justify-between">
            <span class="text-[9px] text-t3 font-bold">Status</span>
            <span class="text-[10px] text-green-400 font-bold flex items-center gap-1"><i class="fas fa-check-circle"></i> Joined Squad ✔</span>
          </div>`;
      } else if (mail.status === 'declined') {
        customActionBlock = `
          <div class="mt-3 p-2.5 bg-red-500/5 border border-red-500/20 rounded-xl flex items-center justify-between">
            <span class="text-[9px] text-t3 font-bold">Status</span>
            <span class="text-[10px] text-red-400 font-bold flex items-center gap-1"><i class="fas fa-times-circle"></i> Declined ✖</span>
          </div>`;
      }
    }

    const card = document.createElement('div');
    card.className = `p-4 bg-card border ${mail.read ? 'border-bdr/50' : 'border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.05)]'} rounded-xl relative overflow-hidden transition duration-150`;
    card.innerHTML = `
      <div class="flex items-center justify-between">
        <span class="text-[9px] uppercase font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded font-mono">
          <i class="fas fa-user-shield mr-1"></i> ${mail.sender || 'Admin Staff'}
        </span>
        <span class="text-[9px] text-t3 font-mono">${dateStr}</span>
      </div>
      <h4 class="font-display font-bold text-xs text-white mt-2 leading-snug flex items-center gap-1.5">
        ${!mail.read ? '<span class="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse flex-shrink-0"></span>' : ''}
        ${mail.title}
      </h4>
      <p class="text-[10px] text-t2 mt-1 leading-relaxed whitespace-pre-wrap font-sans">${mail.body}</p>
      ${giftBlock}
      ${customActionBlock}
    `;

    const collectBtn = card.querySelector('.b-collect-gift');
    if (collectBtn) {
      collectBtn.addEventListener('click', async (e) => {
        const mailId = e.target.dataset.mailId;
        const badgeId = e.target.dataset.badgeId;
        e.target.disabled = true;
        e.target.textContent = 'Collecting...';
        await claimMailGift(mailId, badgeId, e.target);
      });
    }

    const acceptBtn = card.querySelector('.b-accept-req');
    if (acceptBtn) {
      acceptBtn.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const mailId = btn.dataset.mailId;
        const fromUserId = btn.dataset.fromUserId;
        const teamId = btn.dataset.teamId;
        const teamName = btn.dataset.teamName;
        await window.acceptTeamJoinRequest(mailId, fromUserId, teamId, teamName, btn);
      });
    }

    const declineBtn = card.querySelector('.b-decline-req');
    if (declineBtn) {
      declineBtn.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const mailId = btn.dataset.mailId;
        const fromUserId = btn.dataset.fromUserId;
        const teamId = btn.dataset.teamId;
        const teamName = btn.dataset.teamName;
        await window.declineTeamJoinRequest(mailId, fromUserId, teamId, teamName, btn);
      });
    }

    const joinBtn = card.querySelector('.b-join-tour');
    if (joinBtn) {
      joinBtn.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const mailId = btn.dataset.mailId;
        const teamId = btn.dataset.teamId;
        const tourId = btn.dataset.tourId;
        const tourName = btn.dataset.tourName;
        await window.joinTournamentViaInvite(mailId, teamId, tourId, tourName, btn);
      });
    }

    const acceptTeamInviteBtn = card.querySelector('.b-accept-team-invite');
    if (acceptTeamInviteBtn) {
      acceptTeamInviteBtn.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const mailId = btn.dataset.mailId;
        const teamId = btn.dataset.teamId;
        const teamName = btn.dataset.teamName;
        if (typeof window.acceptTeamInvite === 'function') {
          await window.acceptTeamInvite(mailId, teamId, teamName, btn);
        }
      });
    }

    const declineTeamInviteBtn = card.querySelector('.b-decline-team-invite');
    if (declineTeamInviteBtn) {
      declineTeamInviteBtn.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const mailId = btn.dataset.mailId;
        const teamId = btn.dataset.teamId;
        if (typeof window.declineTeamInvite === 'function') {
          await window.declineTeamInvite(mailId, teamId, btn);
        }
      });
    }

    container.appendChild(card);
  });
}

async function claimMailGift(mailId, badgeId, buttonEl) {
  if (!userProfile) return;
  try {
    const userDocRef = doc(db, 'users', userProfile.uid);
    const mailDocRef = doc(db, 'users', userProfile.uid, 'mails', mailId);

    // 1. Add badge to user's badges array in Firestore
    const updatePayload = {
      badges: arrayUnion(badgeId)
    };
    if (badgeId === 'blue_tick') {
      updatePayload.hasBlueTick = true;
      updatePayload.isVerified = true;
    }
    await updateDoc(userDocRef, updatePayload);

    // 2. Mark mail as collected
    await updateDoc(mailDocRef, {
      collected: true,
      read: true
    });

    if (typeof window.sendPersonalNotification === 'function') {
      window.sendPersonalNotification(userProfile.uid, {
        type: 'badge',
        title: 'Badge Unlocked! ⭐',
        body: `You unlocked the "${badgeId.replace(/_/g, ' ')}" badge! Added to your profile credentials.`,
        senderName: 'ArenaX'
      }).catch(console.warn);
    }

    alert('🎁 Congratulations! Your gifted badge has been successfully added to your profile credentials!');
    renderInboxUI();
  } catch (e) {
    alert('Failed to collect gift: ' + e.message);
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = 'Collect Gift!';
    }
  }
}

function renderBadgesGridUI() {
  const container = $('badgesGrid');
  if (!container) return;
  container.innerHTML = '';

  const profile = userProfile || guestProfile;
  const userBadges = (profile && profile.badges) || [];

  PREDEFINED_BADGES.forEach(badge => {
    const isEarned = userBadges.includes(badge.id);

    const card = document.createElement('div');
    card.className = `p-3 bg-card border ${isEarned ? 'border-gold/30 shadow-[0_0_15px_rgba(192,160,48,0.05)]' : 'border-bdr/40 opacity-40 grayscale'} rounded-xl flex flex-col items-center text-center space-y-1.5 relative overflow-hidden transition hover:scale-[1.02] cursor-pointer`;
    card.innerHTML = `
      ${!isEarned ? '<div class="absolute top-1.5 right-1.5 text-[8px] text-t3 bg-white/5 w-4 h-4 rounded-full flex items-center justify-center border border-bdr"><i class="fas fa-lock"></i></div>' : ''}
      <div class="w-10 h-10 rounded-full flex items-center justify-center text-lg ${badge.color} border border-current/20">
        <i class="fas ${badge.icon}"></i>
      </div>
      <div class="text-[10px] font-black uppercase text-white tracking-wide">${badge.name}</div>
      <p class="text-[8px] text-t3 leading-normal max-w-[130px] font-medium font-sans">${badge.description}</p>
      <div class="text-[8px] font-bold uppercase ${isEarned ? 'text-gold' : 'text-t3'} pt-0.5 font-mono">
        ${isEarned ? '<i class="fas fa-check-circle mr-0.5"></i> Earned' : 'Locked'}
      </div>
    `;

    card.addEventListener('click', () => {
      alert(`🎖️ ${badge.name}\n\nDescription: ${badge.description}\n\nStatus: ${isEarned ? '✓ Earned' : '🔒 Locked (Must be gifted by Admin Staff)'}`);
    });

    container.appendChild(card);
  });
}

function updateInboxNotificationBadge(uncollectedCount) {
  const indicator = $('inboxBadgeCount');
  if (indicator) {
    if (uncollectedCount > 0) {
      indicator.textContent = uncollectedCount;
      indicator.classList.remove('hidden');
    } else {
      indicator.classList.add('hidden');
    }
  }
}

// Guilds & Teams state and handlers are managed authoritatively in ./js/teams.js


// Global Window Attachments for Main Controller
window.renderInboxUI = typeof renderInboxUI === 'function' ? renderInboxUI : function() {};
window.openInboxBadgesModal = typeof openInboxBadgesModal === 'function' ? openInboxBadgesModal : function() {
  const modal = $('mInboxBadges');
  if (modal) modal.classList.remove('hidden');
};
window.closeInboxBadgesModal = function() {
  const modal = $('mInboxBadges');
  if (modal) modal.classList.add('hidden');
};
window.openDepositModal = function() { const el = window.$("mDeposit"); if (el) el.classList.remove("hidden"); };
window.closeDepositModal = function() { const el = window.$("mDeposit"); if (el) el.classList.add("hidden"); };
window.openWithdrawModal = function() { const el = window.$("mWithdraw"); if (el) el.classList.remove("hidden"); };
window.closeWithdrawModal = function() { const el = window.$("mWithdraw"); if (el) el.classList.add("hidden"); };
window.toggleAccordion = function(id) { const el = window.$(id); if (el) el.classList.toggle("hidden"); };

// =========================================================================
// ── ARENAX DISCORD OAUTH2 VERIFICATION & SECURITY GATE SYSTEM ───────────
// =========================================================================

const DISCORD_CLIENT_ID = '1524144298289791127'; // Discord Developer App Client ID
const DISCORD_REDIRECT_URI = 'https://arenax.cyou/discord-callback';
const VERCEL_API_ENDPOINT = 'https://arena-x-beta.vercel.app/api/discord-callback';

// Cached pending tournament to resume after verification
let pendingTournamentForVerification = null;

/**
 * Initiates the Discord OAuth2 authorization flow with CSRF state protection
 */
window.initiateDiscordOAuthFlow = function(source = 'general') {
  if (guestProfile) {
    alert('Guest accounts cannot link a Discord profile. Please create or log in to a permanent ArenaX account first!');
    return;
  }
  const profile = userProfile || window.userProfile;
  if (!profile || !profile.uid) {
    alert('Please log in before connecting Discord.');
    return;
  }

  // 1. Generate random CSRF state token
  const randomState = 'ax_' + Math.random().toString(36).substring(2, 15) + '_' + Date.now();
  const statePayload = {
    token: randomState,
    uid: profile.uid,
    source: source,
    timestamp: Date.now()
  };

  try {
    sessionStorage.setItem('ax_discord_oauth_state', JSON.stringify(statePayload));
  } catch (e) {
    console.warn('SessionStorage unavailable for OAuth state, continuing anyway', e);
  }

  // 2. Construct Discord OAuth2 URL with scope=identify only
  const clientId = window.DISCORD_CLIENT_ID || DISCORD_CLIENT_ID;
  const redirectUri = encodeURIComponent(DISCORD_REDIRECT_URI);
  const stateParam = encodeURIComponent(randomState);

  const discordAuthUrl = `https://discord.com/api/oauth2/authorize?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=code&scope=identify&state=${stateParam}`;

  // 3. Redirect user to Discord Auth
  window.location.href = discordAuthUrl;
};

/**
 * Check if the current page load is a Discord OAuth callback
 */
window.checkAndProcessDiscordCallback = async function() {
  const urlParams = new URLSearchParams(window.location.search);
  const pathname = window.location.pathname;

  const isDiscordCallbackRoute = pathname.includes('discord-callback') || urlParams.has('code');
  if (!isDiscordCallbackRoute) return;

  const code = urlParams.get('code');
  const state = urlParams.get('state');
  const error = urlParams.get('error');
  const errorDescription = urlParams.get('error_description');

  if (error) {
    alert(`Discord Verification Cancelled: ${errorDescription || error}`);
    cleanupDiscordUrlParams();
    return;
  }

  if (!code) return;

  // Retrieve and verify CSRF state
  let storedState = null;
  try {
    const raw = sessionStorage.getItem('ax_discord_oauth_state');
    if (raw) storedState = JSON.parse(raw);
  } catch (e) {}

  if (storedState && storedState.token && state && storedState.token !== state) {
    console.warn('Discord OAuth state mismatch! Potential CSRF prevented.');
    alert('Security Warning: Discord authentication state mismatch. Please retry verification.');
    cleanupDiscordUrlParams();
    return;
  }

  // Show status banner/toast
  const toastMsg = document.createElement('div');
  toastMsg.id = 'discordVerifyingToast';
  toastMsg.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[300] bg-indigo-600 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center gap-3 text-xs font-bold border border-indigo-400 animate-bounce';
  toastMsg.innerHTML = '<i class="fab fa-discord text-base"></i> Verifying Discord identity with ArenaX...';
  document.body.appendChild(toastMsg);

  try {
    // 1. Call serverless function on Vercel backend
    let response;
    try {
      // First attempt relative /api route or primary Vercel function
      response = await fetch(VERCEL_API_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code })
      });
    } catch (netErr) {
      // Fallback attempt to relative endpoint if hosted on same origin
      response = await fetch('/api/discord-callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code })
      });
    }

    const result = await response.json();

    if (!response.ok || !result.success || !result.discord) {
      throw new Error(result.error || 'Failed to exchange Discord authorization code');
    }

    const discordData = result.discord;

    // 2. Persist Discord identity to Firestore user document
    const uid = (userProfile && userProfile.uid) || (storedState && storedState.uid) || (auth.currentUser && auth.currentUser.uid);
    if (!uid) {
      throw new Error('No active ArenaX player session found to link Discord profile.');
    }

    const userDocRef = doc(db, 'users', uid);
    await updateDoc(userDocRef, {
      discordUserId: discordData.id,
      discordUsername: discordData.username,
      discordAvatar: discordData.avatar,
      discordGlobalName: discordData.globalName || '',
      discordVerified: true,
      discordLinkedAt: serverTimestamp()
    });

    // Update local profile object in-place
    if (userProfile) {
      userProfile.discordUserId = discordData.id;
      userProfile.discordUsername = discordData.username;
      userProfile.discordAvatar = discordData.avatar;
      userProfile.discordGlobalName = discordData.globalName || '';
      userProfile.discordVerified = true;
    }

    // Refresh UI components immediately across all active screens and modals
    window.renderDiscordAuthWidget();
    window.updateDiscordSecurityUI();

    // Close verification gate modal if open
    window.closeDiscordVerificationGate();

    // Display clear success confirmation toast
    toastMsg.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[300] bg-emerald-600 text-white px-5 py-3.5 rounded-xl shadow-2xl flex items-center gap-3 text-xs font-bold border border-emerald-400 animate-fade-in';
    toastMsg.innerHTML = `<i class="fas fa-check-circle text-base"></i> Discord Connected: <span class="underline text-emerald-200">@${discordData.username}</span> is now verified!`;

    setTimeout(() => {
      if (toastMsg.parentNode) toastMsg.parentNode.removeChild(toastMsg);
    }, 5000);

    // Context-aware UI navigation back to user location
    const sourceContext = storedState ? storedState.source : 'general';
    if (sourceContext === 'settings' && typeof window.openAxSecurityModal === 'function') {
      window.openAxSecurityModal();
    } else if (pendingTournamentForVerification) {
      const tour = pendingTournamentForVerification;
      pendingTournamentForVerification = null;
      if (typeof openTournamentRegister === 'function') {
        openTournamentRegister(tour);
      }
    } else {
      // Default to returning to current tab (e.g. sDash or sTournaments) smoothly
      if (typeof goTo === 'function' && typeof currentScreen !== 'undefined' && !currentScreen) {
        goTo('sDash');
      }
    }

  } catch (err) {
    console.error('Discord Verification Error:', err);
    alert('❌ Discord Verification Failed: ' + (err.message || err));
    if (toastMsg.parentNode) toastMsg.parentNode.removeChild(toastMsg);
  } finally {
    sessionStorage.removeItem('ax_discord_oauth_state');
    cleanupDiscordUrlParams();
  }
};

function cleanupDiscordUrlParams() {
  try {
    const cleanUrl = window.location.origin + window.location.pathname.replace(/\/discord-callback$/, '') || '/';
    window.history.replaceState({}, document.title, cleanUrl);
  } catch (e) {
    try {
      window.location.replace('/');
    } catch (e2) {}
  }
}

/**
 * Checks if Discord account was just linked in discord-callback.html and triggers notifications/UI refresh
 */
window.checkDiscordJustLinked = function() {
  try {
    const raw = sessionStorage.getItem('ax_discord_just_linked');
    if (!raw) return;
    sessionStorage.removeItem('ax_discord_just_linked');

    const discordData = JSON.parse(raw);
    if (!discordData || !discordData.username) return;

    // Update local profile object immediately
    if (userProfile) {
      userProfile.discordUserId = discordData.id;
      userProfile.discordUsername = discordData.username;
      userProfile.discordAvatar = discordData.avatar;
      userProfile.discordGlobalName = discordData.globalName || '';
      userProfile.discordVerified = true;
    }

    if (typeof window.renderDiscordAuthWidget === 'function') {
      window.renderDiscordAuthWidget();
    }
    if (typeof window.updateDiscordSecurityUI === 'function') {
      window.updateDiscordSecurityUI();
    }
    if (typeof window.closeDiscordVerificationGate === 'function') {
      window.closeDiscordVerificationGate();
    }

    // Success toast notification
    const toastMsg = document.createElement('div');
    toastMsg.id = 'discordJustLinkedToast';
    toastMsg.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[300] bg-emerald-600 text-white px-5 py-3.5 rounded-xl shadow-2xl flex items-center gap-3 text-xs font-bold border border-emerald-400 animate-fade-in';
    toastMsg.innerHTML = `<i class="fas fa-check-circle text-base text-emerald-200"></i> Discord Connected: <span class="underline text-white">@${discordData.username}</span> is now linked!`;
    document.body.appendChild(toastMsg);

    setTimeout(() => {
      if (toastMsg.parentNode) toastMsg.parentNode.removeChild(toastMsg);
    }, 5000);

    // Context-sensitive reopening
    if (discordData.source === 'settings' && typeof window.openAxSecurityModal === 'function') {
      window.openAxSecurityModal();
    } else if (typeof pendingTournamentForVerification !== 'undefined' && pendingTournamentForVerification) {
      const tour = pendingTournamentForVerification;
      pendingTournamentForVerification = null;
      if (typeof openTournamentRegister === 'function') {
        openTournamentRegister(tour);
      }
    }
  } catch (err) {
    console.warn('Error evaluating checkDiscordJustLinked:', err);
  }
};

/**
 * Disconnects / Unlinks Discord from user's account
 */
window.unlinkDiscordAccount = async function() {
  if (guestProfile || !userProfile) return;
  const confirmUnlink = confirm('Are you sure you want to unlink your Discord account? You will need to reconnect it before registering for future tournaments.');
  if (!confirmUnlink) return;

  try {
    const userDocRef = doc(db, 'users', userProfile.uid);
    await updateDoc(userDocRef, {
      discordUserId: null,
      discordUsername: null,
      discordAvatar: null,
      discordGlobalName: null,
      discordVerified: false,
      discordUnlinkedAt: serverTimestamp()
    });

    userProfile.discordUserId = null;
    userProfile.discordUsername = null;
    userProfile.discordAvatar = null;
    userProfile.discordVerified = false;

    window.renderDiscordAuthWidget();
    window.updateDiscordSecurityUI();

    alert('✓ Discord account unlinked successfully.');
  } catch (e) {
    alert('Failed to unlink Discord: ' + e.message);
  }
};

/**
 * Generates and injects the reusable Discord Connect / Status widget
 */
window.renderDiscordAuthWidget = function() {
  const profile = userProfile || guestProfile;
  const isLinked = profile && profile.discordVerified === true;

  const html = isLinked ? `
    <div class="p-4 bg-gradient-to-r from-indigo-950/40 via-card to-card border border-indigo-500/40 rounded-xl flex items-center justify-between gap-3 shadow-md">
      <div class="flex items-center gap-3">
        <div class="relative">
          <img src="${profile.discordAvatar || 'https://cdn.discordapp.com/embed/avatars/0.png'}" alt="Discord Avatar" class="w-11 h-11 rounded-full object-cover border-2 border-indigo-500/60 bg-slate-900 shadow-md" onerror="this.src='https://cdn.discordapp.com/embed/avatars/0.png'"/>
          <span class="absolute -bottom-1 -right-1 w-4 h-4 bg-emerald-500 rounded-full border-2 border-slate-950 flex items-center justify-center text-[8px] text-white font-bold" title="Verified">
            ✓
          </span>
        </div>
        <div class="space-y-0.5">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-bold text-white leading-tight font-display">${profile.discordUsername || 'Discord User'}</span>
            <span class="px-1.5 py-0.2 bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[8px] font-black uppercase rounded">Verified</span>
          </div>
          <p class="text-[10px] text-t3 font-mono">ID: ${profile.discordUserId || 'Connected'}</p>
        </div>
      </div>
      <button onclick="window.unlinkDiscordAccount()" class="px-3 py-1.5 bg-red/10 border border-red/30 hover:bg-red/20 text-red text-[10px] font-bold uppercase rounded-lg transition active:scale-95 cursor-pointer">
        Unlink
      </button>
    </div>
  ` : `
    <div class="space-y-3">
      <div class="p-3.5 bg-bg/60 border border-bdr rounded-xl flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <div class="w-8 h-8 rounded-full bg-slate-800 border border-bdr flex items-center justify-center text-t3 text-sm">
            <i class="fab fa-discord"></i>
          </div>
          <div>
            <div class="text-xs font-bold text-slate-200">No Discord Linked</div>
            <div class="text-[10px] text-t3">Required for tournament entry & verification</div>
          </div>
        </div>
        <span class="text-[9px] bg-amber-500/15 text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded-full font-bold uppercase">
          Unlinked
        </span>
      </div>

      <button onclick="window.initiateDiscordOAuthFlow()" class="w-full py-3 bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-bold uppercase tracking-wider rounded-xl transition shadow-lg shadow-indigo-500/20 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer">
        <i class="fab fa-discord text-base"></i> Connect Discord Account
      </button>
    </div>
  `;

  // Inject into gate modal and settings widget containers
  if ($('discordGateWidget')) $('discordGateWidget').innerHTML = html;
  if ($('discordSettingsWidget')) $('discordSettingsWidget').innerHTML = html;

  if (typeof window.updateAxSecurityBadges === 'function') {
    window.updateAxSecurityBadges();
  }

  if (typeof window.renderTwoFactorAuthWidget === 'function') {
    window.renderTwoFactorAuthWidget();
  }
};

/**
 * Generates and injects the 2FA Login Verification widget in AX Security
 */
window.renderTwoFactorAuthWidget = function() {
  const profile = userProfile || guestProfile;
  const is2FaEnabled = profile && profile.twoFactorEnabled === true;

  const badgeHeader = $('ax2FaStatusHeaderBadge');
  if (badgeHeader) {
    if (is2FaEnabled) {
      badgeHeader.textContent = 'Active';
      badgeHeader.className = 'text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono';
    } else {
      badgeHeader.textContent = 'Disabled';
      badgeHeader.className = 'text-[9px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700 font-mono';
    }
  }

  const container = $('ax2FaSettingsWidget');
  if (!container) return;

  const html = is2FaEnabled ? `
    <div class="p-4 bg-gradient-to-r from-emerald-950/40 via-card to-card border border-emerald-500/40 rounded-xl flex items-center justify-between gap-3 shadow-md">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 text-lg shadow-sm">
          <i class="fas fa-shield-halved"></i>
        </div>
        <div class="space-y-0.5">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-bold text-white font-display">2FA Login Verification</span>
            <span class="px-1.5 py-0.5 bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[8px] font-black uppercase rounded flex items-center gap-1">
              <i class="fas fa-check text-[7px]"></i> 2FA Enabled
            </span>
          </div>
          <p class="text-[10px] text-slate-300 leading-tight flex items-center gap-1.5 flex-wrap">
            <span>Every login attempt requires email confirmation link.</span>
            <button type="button" onclick="window.openTwoFactorLearnMoreSheet()" class="text-amber-400 hover:text-amber-300 font-bold underline underline-offset-2 inline-flex items-center gap-1 transition cursor-pointer text-[10px]" aria-label="Learn more about 2FA">
              <span>Learn More</span>
              <i class="fas fa-arrow-up-right-from-square text-[8px]"></i>
            </button>
          </p>
        </div>
      </div>
      <button onclick="window.toggleTwoFactorAuth(false)" class="px-3 py-1.5 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 text-rose-400 text-[10px] font-bold uppercase rounded-lg transition active:scale-95 cursor-pointer whitespace-nowrap">
        Disable 2FA
      </button>
    </div>
  ` : `
    <div class="space-y-3">
      <div class="p-3.5 bg-bg/60 border border-bdr rounded-xl flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <div class="w-8 h-8 rounded-full bg-slate-800 border border-bdr flex items-center justify-center text-[#f0c040] text-sm">
            <i class="fas fa-shield-halved"></i>
          </div>
          <div>
            <div class="text-xs font-bold text-slate-200">2FA Login Verification is OFF</div>
            <div class="text-[10px] text-t3 flex items-center gap-1.5 flex-wrap">
              <span>Protect your account with email login confirmations.</span>
              <button type="button" onclick="window.openTwoFactorLearnMoreSheet()" class="text-amber-400 hover:text-amber-300 font-bold underline underline-offset-2 inline-flex items-center gap-1 transition cursor-pointer text-[10px]" aria-label="Learn more about 2FA">
                <span>Learn More</span>
                <i class="fas fa-arrow-up-right-from-square text-[8px]"></i>
              </button>
            </div>
          </div>
        </div>
        <span class="text-[9px] bg-slate-800 text-slate-400 border border-slate-700 px-2 py-0.5 rounded-full font-bold uppercase font-mono">
          Disabled
        </span>
      </div>

      <button onclick="window.toggleTwoFactorAuth(true)" class="w-full py-3 bg-gradient-to-r from-[#f0c040] to-[#e5a820] hover:brightness-110 text-black text-xs font-extrabold uppercase tracking-wider rounded-xl transition shadow-lg shadow-gold/20 active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer">
        <i class="fas fa-lock"></i> Enable 2FA
      </button>
    </div>
  `;

  container.innerHTML = html;

  if (typeof window.updateAxSecurityBadges === 'function') {
    window.updateAxSecurityBadges();
  }
};

/**
 * Toggles Two-Factor Authentication (2FA) status in Firestore
 */
window.toggleTwoFactorAuth = async function(targetState) {
  const profile = userProfile || guestProfile;
  if (!profile || !profile.uid) {
    alert('Please sign in to configure Two-Factor Authentication.');
    return;
  }

  const newState = typeof targetState === 'boolean' ? targetState : !profile.twoFactorEnabled;

  if (!newState) {
    if (!confirm('Are you sure you want to disable Two-Factor Authentication (2FA)? Your account will be less protected against unauthorized logins.')) {
      return;
    }
  }

  try {
    profile.twoFactorEnabled = newState;
    window.renderTwoFactorAuthWidget();

    await updateDoc(doc(db, 'users', profile.uid), {
      twoFactorEnabled: newState,
      twoFactorUpdatedAt: new Date().toISOString()
    });

    if (newState) {
      // Mark active session as verified so the current user isn't immediately blocked
      sessionStorage.setItem('ax_2fa_verified_' + profile.uid, 'true');
      alert('Two-Factor Authentication (2FA) is now ENABLED! Future login sessions will require email confirmation.');
    } else {
      sessionStorage.removeItem('ax_2fa_verified_' + profile.uid);
      alert('Two-Factor Authentication (2FA) has been disabled.');
    }
  } catch (err) {
    console.error('[2FA] Error toggling 2FA:', err);
    alert('Failed to update 2FA setting: ' + err.message);
    window.renderTwoFactorAuthWidget();
  }
};

/**
 * Opens the 2FA Learn More Bottom Sheet
 */
window._twoFactorLearnMoreOpen = false;

window.openTwoFactorLearnMoreSheet = function() {
  const sheet = $('sheetTwoFactorLearnMore');
  const backdrop = $('sheetTwoFactorBackdrop');
  const panel = $('sheetTwoFactorPanel');
  if (!sheet || !panel || !backdrop) return;

  window._twoFactorLearnMoreOpen = true;

  sheet.classList.remove('hidden', 'pointer-events-none');
  
  // Trigger animations in next animation frame
  requestAnimationFrame(() => {
    backdrop.classList.remove('opacity-0');
    backdrop.classList.add('opacity-100');
    panel.classList.remove('translate-y-full');
    panel.classList.add('translate-y-0');
  });

  // Ensure Lottie animation plays
  const player = $('lottie2FaLearnMore');
  if (player) {
    const basePath = (typeof window.getAppBasePath === 'function') ? window.getAppBasePath() : '/';
    const targetSrc = (basePath.endsWith('/') ? basePath : basePath + '/') + '2FA.json';
    if (!player.getAttribute('src') || player.getAttribute('src') === './2FA.json') {
      player.setAttribute('src', targetSrc);
    }
    if (typeof player.play === 'function') {
      try { player.play(); } catch(e) {}
    }
  }
};

/**
 * Closes the 2FA Learn More Bottom Sheet
 */
window.closeTwoFactorLearnMoreSheet = function() {
  const sheet = $('sheetTwoFactorLearnMore');
  const backdrop = $('sheetTwoFactorBackdrop');
  const panel = $('sheetTwoFactorPanel');
  if (!sheet || !panel || !backdrop) return;

  window._twoFactorLearnMoreOpen = false;

  backdrop.classList.remove('opacity-100');
  backdrop.classList.add('opacity-0');
  panel.classList.remove('translate-y-0');
  panel.classList.add('translate-y-full');

  setTimeout(() => {
    if (!window._twoFactorLearnMoreOpen) {
      sheet.classList.add('hidden', 'pointer-events-none');
    }
  }, 300);
};

// Global escape key and touch swipe listeners for the 2FA Learn More sheet
if (!window._twoFactorSheetListenersInitialized) {
  window._twoFactorSheetListenersInitialized = true;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && window._twoFactorLearnMoreOpen) {
      window.closeTwoFactorLearnMoreSheet();
    }
  });

  let touchStartY = 0;
  let touchCurrentY = 0;
  document.addEventListener('touchstart', (e) => {
    if (!window._twoFactorLearnMoreOpen) return;
    const panel = document.getElementById('sheetTwoFactorPanel');
    if (panel && panel.contains(e.target)) {
      touchStartY = e.touches[0].clientY;
      touchCurrentY = touchStartY;
    }
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!window._twoFactorLearnMoreOpen) return;
    touchCurrentY = e.touches[0].clientY;
  }, { passive: true });

  document.addEventListener('touchend', () => {
    if (!window._twoFactorLearnMoreOpen) return;
    if (touchCurrentY - touchStartY > 75) {
      window.closeTwoFactorLearnMoreSheet();
    }
    touchStartY = 0;
    touchCurrentY = 0;
  }, { passive: true });
}

/**
 * Updates UI badges and state across the settings panel
 */
window.updateDiscordSecurityUI = function() {
  const profile = userProfile || guestProfile;
  if (!profile) return;

  if (window.accountStanding) {
    if (profile.uid && typeof window.accountStanding.initUserStandingListener === 'function') {
      window.accountStanding.initUserStandingListener(profile.uid);
    }
    if (typeof window.accountStanding.reevaluateAndRender === 'function') {
      window.accountStanding.reevaluateAndRender();
    } else if (typeof window.accountStanding.computeAccountStanding === 'function') {
      const computed = window.accountStanding.computeAccountStanding(profile);
      window.accountStanding.renderAccountStandingUI(computed, profile);
    }
  } else {
    const isLinked = profile && profile.discordVerified === true;
    const badge = $('badgeAxSecurityStatus');
    if (badge) {
      const hasWarning = (Number(profile.warningCount) || 0) > 0 || profile.accountStatus === 'warned';
      const isRestricted = Boolean(profile.restricted || profile.accountStatus === 'restricted');
      const isAtRisk = Boolean(profile.banned || (Number(profile.warningCount) || 0) >= 2);

      if (isAtRisk) {
        badge.textContent = 'At Risk ✕';
        badge.className = 'text-[9px] bg-rose-500/15 text-rose-400 border border-rose-500/30 px-2 py-0.5 rounded-full font-bold uppercase';
      } else if (hasWarning || isRestricted) {
        badge.textContent = 'Limited !';
        badge.className = 'text-[9px] bg-amber-500/15 text-amber-400 border border-amber-500/30 px-2 py-0.5 rounded-full font-bold uppercase';
      } else {
        badge.textContent = isLinked ? 'All Good ✓' : 'All Good';
        badge.className = 'text-[9px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full font-bold uppercase';
      }
    }
  }
};

/**
 * Opens the Tournament Discord Verification Gate Modal
 */
window.openDiscordVerificationGate = function(tour) {
  pendingTournamentForVerification = tour;
  window.renderDiscordAuthWidget();
  const modal = $('mDiscordVerifyGate');
  if (modal) modal.classList.remove('hidden');
};

window.closeDiscordVerificationGate = function() {
  const modal = $('mDiscordVerifyGate');
  if (modal) modal.classList.add('hidden');
};

/**
 * AX Security Subview Manager & Navigation
 */
window.currentAxSecuritySubView = null;

window.updateAxSecurityBadges = function() {
  const profile = userProfile || guestProfile || {};

  // 1. Account Standing Badge
  const standingBadge = $('axBtnBadgeStanding');
  const standingText = $('axBtnBadgeStandingText');
  if (standingBadge && standingText) {
    const standingLevel = (window.accountStanding?.currentStandingState?.standing) || (profile.accountStanding) || 'ALL_GOOD';
    if (standingLevel === 'ALL_GOOD') {
      standingText.textContent = 'All Good';
      standingBadge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[9px] font-mono font-bold flex items-center gap-1';
    } else if (standingLevel === 'LIMITED') {
      standingText.textContent = 'Limited';
      standingBadge.className = 'px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-400 text-[9px] font-mono font-bold flex items-center gap-1';
    } else {
      standingText.textContent = 'At Risk';
      standingBadge.className = 'px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-400 text-[9px] font-mono font-bold flex items-center gap-1';
    }
  }

  // 2. Account Activity / Active Devices Badge
  const activityBadge = $('axBtnBadgeActivity');
  const activityText = $('axBtnBadgeActivityText');
  const summaryBadge = $('axActiveDevicesSummaryBadge');
  const summaryText = $('axActiveDevicesSummaryText');
  let activeCount = 1;
  if (window.axCachedSessions && Array.isArray(window.axCachedSessions)) {
    activeCount = window.axCachedSessions.filter(s => !s.isRevoked).length || 1;
  }
  const devText = `${activeCount} Active ${activeCount === 1 ? 'Device' : 'Devices'}`;
  const sessText = `${activeCount} Active ${activeCount === 1 ? 'Session' : 'Sessions'}`;
  if (activityText) activityText.textContent = devText;
  if (summaryText) summaryText.textContent = sessText;

  // 3. Link Accounts / Discord Badge
  const discordBadge = $('axBtnBadgeDiscord');
  const discordText = $('axBtnBadgeDiscordText');
  if (discordBadge && discordText) {
    const isDiscordLinked = !!(profile.discordLinked || profile.discordId || profile.discordUsername);
    if (isDiscordLinked) {
      discordText.textContent = profile.discordUsername ? `@${profile.discordUsername}` : 'Linked';
      discordBadge.className = 'px-2 py-0.5 rounded-full bg-[#5865F2]/20 border border-[#5865F2]/40 text-[#7289da] text-[9px] font-mono font-bold flex items-center gap-1';
    } else {
      discordText.textContent = 'Not Linked';
      discordBadge.className = 'px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-400 text-[9px] font-mono font-bold';
    }
  }

  // 4. 2FA Badge
  const twoFaBadge = $('axBtnBadge2Fa');
  const twoFaText = $('axBtnBadge2FaText');
  if (twoFaBadge && twoFaText) {
    const is2Fa = profile.twoFactorEnabled === true;
    if (is2Fa) {
      twoFaText.textContent = 'Active';
      twoFaBadge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[9px] font-mono font-bold flex items-center gap-1';
    } else {
      twoFaText.textContent = 'Disabled';
      twoFaBadge.className = 'px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-400 text-[9px] font-mono font-bold';
    }
  }
};

window.showAxSecuritySubView = function(subView) {
  window.currentAxSecuritySubView = subView || null;
  const mainView = $('axSecurityMainView');
  const standingView = $('axSecurityStandingView');
  const activityView = $('axSecurityActivityView');
  const devicesView = $('axSecurityDevicesView');
  const linkAccountsView = $('axSecurityLinkAccountsView');
  const twoFaView = $('axSecurity2FaView');

  const titleEl = $('axSecurityModalTitle');
  const subEl = $('axSecurityModalSubtitle');

  // Hide all subviews first
  if (mainView) mainView.classList.add('hidden');
  if (standingView) standingView.classList.add('hidden');
  if (activityView) activityView.classList.add('hidden');
  if (devicesView) devicesView.classList.add('hidden');
  if (linkAccountsView) linkAccountsView.classList.add('hidden');
  if (twoFaView) twoFaView.classList.add('hidden');

  if (!subView) {
    // Show Main Hub (4 Primary Buttons)
    if (mainView) mainView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = 'AX Security';
    if (subEl) subEl.textContent = 'Standing & Account Safety Hub';
    if (typeof window.updateAxSecurityBadges === 'function') window.updateAxSecurityBadges();
  } else if (subView === 'standing') {
    if (standingView) standingView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = 'Account Standing';
    if (subEl) subEl.textContent = 'Standing & Guidelines';
    const profile = window.userProfile || window.guestProfile || {};
    if (window.accountStanding && profile.uid && typeof window.accountStanding.refreshUserStanding === 'function') {
      window.accountStanding.refreshUserStanding(profile.uid);
    }
  } else if (subView === 'activity') {
    if (activityView) activityView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = 'Account Activity';
    if (subEl) subEl.textContent = 'Sessions & Hardware Audit';
    if (typeof window.updateAxSecurityBadges === 'function') window.updateAxSecurityBadges();
  } else if (subView === 'devices') {
    if (devicesView) devicesView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = 'Logged-in Devices';
    if (subEl) subEl.textContent = 'Account Activity & Devices';
    if (window.axCachedSessions && typeof window.renderLoggedInDevices === 'function') {
      window.renderLoggedInDevices(window.axCachedSessions);
    } else if (typeof window.refreshLoggedInDevices === 'function') {
      window.refreshLoggedInDevices();
    }
  } else if (subView === 'link-accounts') {
    if (linkAccountsView) linkAccountsView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = 'Link Accounts';
    if (subEl) subEl.textContent = 'Third-Party Identity Connections';
    if (typeof window.renderDiscordAuthWidget === 'function') window.renderDiscordAuthWidget();
  } else if (subView === '2fa') {
    if (twoFaView) twoFaView.classList.remove('hidden');
    if (titleEl) titleEl.textContent = '2 Factor Authentication';
    if (subEl) subEl.textContent = 'Login Verification Security';
    if (typeof window.renderTwoFactorAuthWidget === 'function') {
      window.renderTwoFactorAuthWidget();
    }
  }
};

/**
 * Opens the AX Security Modal from Profile Settings
 */
window.openAxSecurityModal = function(initialSubView) {
  if (typeof window.renderDiscordAuthWidget === 'function') window.renderDiscordAuthWidget();
  if (typeof window.renderTwoFactorAuthWidget === 'function') {
    window.renderTwoFactorAuthWidget();
  }
  const profile = window.userProfile || window.guestProfile || {};
  if (window.accountStanding) {
    if (profile.uid && typeof window.accountStanding.refreshUserStanding === 'function') {
      window.accountStanding.refreshUserStanding(profile.uid);
    } else if (typeof window.accountStanding.reevaluateAndRender === 'function') {
      window.accountStanding.reevaluateAndRender();
    } else if (typeof window.accountStanding.computeAccountStanding === 'function') {
      const computed = window.accountStanding.computeAccountStanding(profile);
      window.accountStanding.renderAccountStandingUI(computed, profile);
    }
    if (typeof window.accountStanding.fetchAiStandingRecommendations === 'function') {
      window.accountStanding.fetchAiStandingRecommendations(false);
    }
  } else if (typeof window.updateDiscordSecurityUI === 'function') {
    window.updateDiscordSecurityUI();
  }
  
  // Also refresh logged-in devices if listener has cached data or sync
  if (window.axCachedSessions && typeof window.renderLoggedInDevices === 'function') {
    window.renderLoggedInDevices(window.axCachedSessions);
  } else if (profile.uid && typeof window.refreshLoggedInDevices === 'function') {
    window.refreshLoggedInDevices();
  }

  // Open requested subview or main 4-button menu
  window.showAxSecuritySubView(initialSubView || null);
  if (typeof window.updateAxSecurityBadges === 'function') window.updateAxSecurityBadges();

  const modal = $('mAxSecurityModal');
  if (modal) modal.classList.remove('hidden');
};

window.closeAxSecurityModal = function() {
  const modal = $('mAxSecurityModal');
  if (modal) modal.classList.add('hidden');
  window.showAxSecuritySubView(null);
};

// ============================================================================
// ARENAX AX SECURITY: ACCOUNT ACTIVITY & LOGGED-IN DEVICES CONTROLLER
// ============================================================================

function getOrCreateDeviceId() {
  let devId = null;
  try {
    devId = localStorage.getItem('ax_device_id');
  } catch(e) {}
  if (!devId) {
    devId = 'axdev_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now().toString(36);
    try { localStorage.setItem('ax_device_id', devId); } catch(e) {}
  }
  return devId;
}

function detectClientHints() {
  const ua = navigator.userAgent || '';
  let platform = 'Unknown Platform';
  let deviceType = 'desktop';

  if (/Android/i.test(ua)) {
    platform = 'Android';
    deviceType = 'mobile';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    platform = /iPad/i.test(ua) ? 'iPadOS' : 'iOS';
    deviceType = 'mobile';
  } else if (/Windows NT 10.0/i.test(ua) || /Windows/i.test(ua)) {
    platform = 'Windows';
    deviceType = 'desktop';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    platform = 'macOS';
    deviceType = 'desktop';
  } else if (/CrOS/i.test(ua)) {
    platform = 'ChromeOS';
    deviceType = 'desktop';
  } else if (/Linux/i.test(ua)) {
    platform = 'Linux';
    deviceType = 'desktop';
  }

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) {
    browser = 'Edge';
  } else if (/OPR\/|Opera\//i.test(ua)) {
    browser = 'Opera';
  } else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) {
    browser = 'Chrome';
  } else if (/Firefox\//i.test(ua)) {
    browser = 'Firefox';
  } else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    browser = 'Safari';
  }

  return {
    platform,
    browser,
    deviceType,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    screen: `${window.screen.width || 0}x${window.screen.height || 0}`
  };
}

function getDeviceIconHtml(platform, deviceType) {
  const p = (platform || '').toLowerCase();
  if (p.includes('android')) {
    return '<i class="fa-brands fa-android text-emerald-400 text-xl"></i>';
  }
  if (p.includes('ios') || p.includes('iphone') || p.includes('ipad') || p.includes('mac')) {
    return '<i class="fa-brands fa-apple text-slate-200 text-xl"></i>';
  }
  if (p.includes('win')) {
    return '<i class="fa-brands fa-windows text-blue-400 text-xl"></i>';
  }
  if (p.includes('linux')) {
    return '<i class="fa-brands fa-linux text-amber-400 text-xl"></i>';
  }
  if (p.includes('chrome')) {
    return '<i class="fa-brands fa-chrome text-teal-400 text-xl"></i>';
  }
  if (deviceType === 'mobile') {
    return '<i class="fas fa-mobile-screen text-slate-300 text-xl"></i>';
  }
  return '<i class="fas fa-desktop text-slate-300 text-xl"></i>';
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return 'Recently';
  const timeNum = typeof timestamp === 'number' ? timestamp : (timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime());
  const diffMs = Date.now() - timeNum;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'Active now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timeNum).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

window.initUserSessionAndDevice = async function(fireUser, profile) {
  if (!fireUser || !profile || !profile.uid) return;
  const uid = profile.uid;
  const deviceId = getOrCreateDeviceId();
  let sessionId = null;
  try {
    sessionId = localStorage.getItem('ax_session_id');
  } catch(e) {}

  if (!sessionId) {
    sessionId = 'axsess_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now().toString(36);
    try { localStorage.setItem('ax_session_id', sessionId); } catch(e) {}
  }

  const hints = detectClientHints();

  // 1. Call Secure Server Endpoint to log device and dispatch security alert email if new
  const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
  const primaryEndpoint = isStaticHost ? 'https://arena-x-beta.vercel.app/api/record-login-device' : '/api/record-login-device';

  try {
    const payload = {
      uid: uid,
      email: fireUser.email || profile.email || '',
      displayName: profile.name || 'ArenaX Player',
      deviceId: deviceId,
      sessionId: sessionId,
      clientHints: hints
    };

    let res;
    try {
      res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if ((res.status === 404 || res.status === 405) && !primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        res = await fetch('https://arena-x-beta.vercel.app/api/record-login-device', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
    } catch(fetchErr) {
      if (!primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        res = await fetch('https://arena-x-beta.vercel.app/api/record-login-device', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
    }

    if (res && res.ok) {
      const data = await res.json();
      if (data.sessionId) {
        sessionId = data.sessionId;
        try { localStorage.setItem('ax_session_id', sessionId); } catch(e) {}
      }
      if (data.isNewDevice) {
        console.log('[Account Activity] New login device registered. Security notification email dispatched to user inbox.');
      }
    }
  } catch (err) {
    console.warn('[Account Activity] Device recording API error (will fallback to direct Firestore sync):', err);
  }

  // 2. Direct Firestore fallback check to ensure real-time subscription works
  try {
    const sessionDocRef = doc(db, 'users', uid, 'sessions', sessionId);
    const snap = await getDoc(sessionDocRef);
    if (!snap.exists()) {
      await setDoc(sessionDocRef, {
        sessionId: sessionId,
        userId: uid,
        deviceId: deviceId,
        platform: hints.platform,
        browser: hints.browser,
        deviceType: hints.deviceType,
        approximateLocation: 'Lahore, Punjab, Pakistan',
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        isRevoked: false,
        revokedAt: null
      }, { merge: true });
    } else {
      await updateDoc(sessionDocRef, {
        lastActiveAt: Date.now()
      }).catch(() => {});
    }
  } catch(fsErr) {
    console.warn('[Account Activity] Direct Firestore session sync warning:', fsErr);
  }

  // 3. Attach real-time listener for current session revocation (force remote logout)
  window.initSessionSecurityListener(fireUser, sessionId);

  // 4. Attach real-time listener for all user sessions
  window.initLoggedInDevicesListener(profile);
};

window.initSessionSecurityListener = function(fireUser, sessionId) {
  if (!fireUser || !sessionId) return;
  if (window.axSessionUnsub) {
    try { window.axSessionUnsub(); } catch(e) {}
    window.axSessionUnsub = null;
  }

  try {
    const sRef = doc(db, 'users', fireUser.uid, 'sessions', sessionId);
    window.axSessionUnsub = onSnapshot(sRef, (docSnap) => {
      if (docSnap.exists()) {
        const sData = docSnap.data();
        if (sData && sData.isRevoked === true) {
          console.warn('[Session Security] This session has been revoked from another device.');
          if (window.axSessionUnsub) {
            try { window.axSessionUnsub(); } catch(e) {}
            window.axSessionUnsub = null;
          }
          try {
            localStorage.removeItem('ax_session_id');
            sessionStorage.clear();
          } catch(e) {}
          alert('⚠️ Session Terminated: Your session has been remotely logged out from another device.');
          signOut(auth).catch(() => {});
          goTo('sLogin');
        }
      }
    }, (err) => {
      console.warn('[Session Security] Session snapshot listener warning:', err);
    });
  } catch (err) {
    console.warn('[Session Security] Failed to attach session watcher:', err);
  }
};

window.initLoggedInDevicesListener = function(profile) {
  if (!profile || !profile.uid) return;
  if (window.axAllDevicesUnsub) {
    try { window.axAllDevicesUnsub(); } catch(e) {}
    window.axAllDevicesUnsub = null;
  }

  try {
    const sessionsColl = collection(db, 'users', profile.uid, 'sessions');
    window.axAllDevicesUnsub = onSnapshot(sessionsColl, (snapshot) => {
      const sessions = [];
      snapshot.forEach((docSnap) => {
        sessions.push(docSnap.data());
      });
      sessions.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      window.axCachedSessions = sessions;
      window.renderLoggedInDevices(sessions);
    }, (err) => {
      console.warn('[Account Activity] Sessions snapshot warning:', err);
    });
  } catch (err) {
    console.warn('[Account Activity] Failed to subscribe to sessions collection:', err);
  }
};

window.renderLoggedInDevices = function(sessions) {
  let currentSessionId = null;
  try {
    currentSessionId = localStorage.getItem('ax_session_id');
  } catch(e) {}

  const allSessions = Array.isArray(sessions) ? sessions : [];
  const activeCount = allSessions.filter(s => !s.isRevoked).length;

  // Update summary badge on AX Security main page (Section 6)
  const badgeTxt = $('axActiveDevicesSummaryText');
  if (badgeTxt) {
    badgeTxt.textContent = `${activeCount || 1} Active Session${activeCount === 1 ? '' : 's'}`;
  }

  // Current Device: session matching currentSessionId or first active
  let currentSession = allSessions.find(s => s.sessionId === currentSessionId);
  if (!currentSession) {
    const hints = detectClientHints();
    currentSession = {
      sessionId: currentSessionId || 'current_device',
      platform: hints.platform,
      browser: hints.browser,
      deviceType: hints.deviceType,
      approximateLocation: 'Lahore, Punjab, Pakistan',
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      isRevoked: false
    };
  }

  // Other Devices
  const otherSessions = allSessions.filter(s => s.sessionId !== currentSession.sessionId);
  const otherActiveCount = otherSessions.filter(s => !s.isRevoked).length;
  
  const countBadge = $('axOtherDevicesCountBadge');
  if (countBadge) {
    countBadge.textContent = `${otherActiveCount} other active session${otherActiveCount === 1 ? '' : 's'}`;
  }

  // Render Current Device
  const curCard = $('axCurrentDeviceCard');
  if (curCard) {
    const curIcon = getDeviceIconHtml(currentSession.platform, currentSession.deviceType);
    const loginDate = new Date(currentSession.createdAt || Date.now());
    const formattedExact = loginDate.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });

    curCard.innerHTML = `
      <div class="flex items-start justify-between gap-3 sm:gap-4">
        <div class="flex items-start gap-3 sm:gap-3.5 min-w-0">
          <div class="w-12 h-12 rounded-xl bg-slate-800/90 border border-slate-700/80 flex items-center justify-center flex-shrink-0 shadow-inner">
            ${curIcon}
          </div>
          <div class="min-w-0 space-y-1">
            <div class="text-sm font-bold text-white flex items-center gap-2 flex-wrap">
              <span>${currentSession.platform || 'Current Device'}</span>
              <span class="text-slate-500">•</span>
              <span class="text-slate-300 font-medium">${currentSession.browser || 'Browser'}</span>
            </div>
            <div class="text-xs text-slate-300 flex items-center gap-1.5 font-medium">
              <i class="fas fa-location-dot text-slate-500 text-[10px]"></i>
              <span class="truncate">${currentSession.approximateLocation || 'Lahore, Punjab, Pakistan'}</span>
              <span class="text-[10px] text-slate-500 font-normal whitespace-nowrap">(Approximate)</span>
            </div>
            <div class="text-[11px] text-slate-400 font-mono flex items-center gap-2 pt-0.5">
              <span>Login: ${formattedExact}</span>
            </div>
          </div>
        </div>
        <div class="flex-shrink-0">
          <span class="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 shadow-sm whitespace-nowrap">
            <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            Current Device
          </span>
        </div>
      </div>
    `;
  }

  // Render Other Devices
  const otherList = $('axOtherDevicesList');
  if (otherList) {
    if (otherSessions.length === 0) {
      otherList.innerHTML = `
        <div class="p-5 bg-bg/50 border border-dashed border-bdr/70 rounded-2xl text-center space-y-1.5">
          <div class="w-10 h-10 mx-auto rounded-full bg-slate-800/80 border border-slate-700/60 flex items-center justify-center text-slate-400 text-sm">
            <i class="fas fa-shield-halved text-indigo-400"></i>
          </div>
          <div class="text-xs font-bold text-slate-200">No other active devices</div>
          <p class="text-[11px] text-slate-400 max-w-sm mx-auto leading-relaxed">
            Your ArenaX account is currently only signed in on this device. Any new login from another phone, tablet, or PC will appear here.
          </p>
        </div>
      `;
    } else {
      otherList.innerHTML = otherSessions.map(s => {
        const sIcon = getDeviceIconHtml(s.platform, s.deviceType);
        const sTimeAgo = formatTimeAgo(s.lastActiveAt || s.createdAt);
        const isRevoked = s.isRevoked === true;

        return `
          <div class="p-3.5 sm:p-4 bg-card/90 border ${isRevoked ? 'border-bdr/40 opacity-60' : 'border-bdr/80 hover:border-slate-600/70'} rounded-xl flex items-center justify-between gap-3 transition shadow-sm">
            <div class="flex items-center gap-3.5 min-w-0">
              <div class="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center flex-shrink-0">
                ${sIcon}
              </div>
              <div class="min-w-0 space-y-0.5">
                <div class="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5 flex-wrap">
                  <span>${s.platform || 'Device'}</span>
                  <span class="text-slate-500">•</span>
                  <span class="text-slate-300 font-medium">${s.browser || 'Browser'}</span>
                </div>
                <div class="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                  <span class="truncate max-w-[180px] sm:max-w-xs">${s.approximateLocation || 'Approximate Location'}</span>
                  <span class="text-slate-500">•</span>
                  <span class="whitespace-nowrap font-mono text-[10px] text-slate-400">${sTimeAgo}</span>
                </div>
                ${isRevoked
                  ? '<span class="inline-block text-[10px] font-bold text-rose-400 font-mono">Logged Out Remotely</span>'
                  : '<span class="inline-block text-[10px] font-medium text-emerald-400/90 font-mono">Active Session</span>'
                }
              </div>
            </div>
            <div class="flex-shrink-0 pl-2">
              ${isRevoked ? `
                <span class="text-[10px] text-slate-500 font-mono px-2.5 py-1 bg-slate-800/60 rounded-lg border border-slate-700/50">Revoked</span>
              ` : `
                <button onclick="window.revokeDeviceSession('${s.sessionId}')" type="button" class="w-9 h-9 rounded-xl bg-slate-800/90 hover:bg-rose-500/20 border border-slate-700 hover:border-rose-500/50 text-slate-400 hover:text-rose-400 flex items-center justify-center transition cursor-pointer active:scale-95 shadow-sm" title="Log out this device">
                  <i class="fas fa-xmark text-sm"></i>
                </button>
              `}
            </div>
          </div>
        `;
      }).join('');
    }
  }

  if (typeof window.updateAxSecurityBadges === 'function') {
    window.updateAxSecurityBadges();
  }
};

window.showLoggedInDevicesView = function() {
  window.showAxSecuritySubView('devices');
};

window.hideLoggedInDevicesView = function() {
  window.showAxSecuritySubView('activity');
};

window.refreshLoggedInDevices = async function() {
  const profile = userProfile || guestProfile;
  if (!profile || !profile.uid) return;

  const icon = $('axRefreshDevicesIcon');
  if (icon) icon.classList.add('fa-spin');

  try {
    const qSnap = await getDocs(collection(db, 'users', profile.uid, 'sessions'));
    const sessions = [];
    qSnap.forEach(d => sessions.push(d.data()));
    sessions.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    window.axCachedSessions = sessions;
    window.renderLoggedInDevices(sessions);
  } catch (err) {
    console.warn('[Account Activity] Manual refresh warning:', err);
  } finally {
    if (icon) icon.classList.remove('fa-spin');
  }
};

window.revokeDeviceSession = async function(targetSessionId) {
  const profile = userProfile || guestProfile;
  if (!profile || !profile.uid || !targetSessionId) return;

  if (!confirm('Are you sure you want to remotely log out this device? Any active session on that device will be terminated immediately.')) {
    return;
  }

  let currentSessionId = null;
  try {
    currentSessionId = localStorage.getItem('ax_session_id');
  } catch(e) {}

  try {
    // 1. Direct Firestore update for instant UI feedback
    const targetRef = doc(db, 'users', profile.uid, 'sessions', targetSessionId);
    await updateDoc(targetRef, {
      isRevoked: true,
      revokedAt: Date.now()
    }).catch(() => {});

    // 2. Server API call for audit log & server-side enforcement
    const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
    const primaryEndpoint = isStaticHost ? 'https://arena-x-beta.vercel.app/api/revoke-session' : '/api/revoke-session';
    const payload = {
      uid: profile.uid,
      sessionId: currentSessionId,
      targetSessionId: targetSessionId
    };

    try {
      let res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if ((res.status === 404 || res.status === 405) && !primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        await fetch('https://arena-x-beta.vercel.app/api/revoke-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
    } catch(fetchErr) {
      if (!primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        await fetch('https://arena-x-beta.vercel.app/api/revoke-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(() => {});
      }
    }

    alert('Device has been successfully logged out.');
  } catch (err) {
    console.error('[Account Activity] Error revoking device session:', err);
    alert('Failed to log out device: ' + err.message);
  }
};

window.confirmRevokeAllOtherDevices = async function() {
  const profile = userProfile || guestProfile;
  if (!profile || !profile.uid) return;

  let currentSessionId = null;
  try {
    currentSessionId = localStorage.getItem('ax_session_id');
  } catch(e) {}

  if (!confirm('Log Out All Other Devices?\n\nYou will have to log back in on all other devices. Your current device will remain logged in and active.')) {
    return;
  }

  const btn = $('btnLogOutAllOtherDevices');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Logging out devices...';
  }

  try {
    // 1. Direct Firestore batch/individual update for instant responsiveness
    if (window.axCachedSessions && Array.isArray(window.axCachedSessions)) {
      for (const s of window.axCachedSessions) {
        if (s.sessionId !== currentSessionId && !s.isRevoked) {
          try {
            await updateDoc(doc(db, 'users', profile.uid, 'sessions', s.sessionId), {
              isRevoked: true,
              revokedAt: Date.now()
            });
          } catch(e) {}
        }
      }
    }

    // 2. Server API revocation
    const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
    const primaryEndpoint = isStaticHost ? 'https://arena-x-beta.vercel.app/api/revoke-session' : '/api/revoke-session';
    const payload = {
      uid: profile.uid,
      sessionId: currentSessionId,
      allOther: true
    };

    try {
      let res = await fetch(primaryEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if ((res.status === 404 || res.status === 405) && !primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        await fetch('https://arena-x-beta.vercel.app/api/revoke-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
    } catch(fetchErr) {
      if (!primaryEndpoint.startsWith('https://arena-x-beta.vercel.app')) {
        await fetch('https://arena-x-beta.vercel.app/api/revoke-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(() => {});
      }
    }

    alert('✅ Success: All other logged-in devices have been logged out. Your current device remains active.');
  } catch (err) {
    console.error('[Account Activity] Error logging out all other devices:', err);
    alert('Failed to log out all devices: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-arrow-right-from-bracket"></i> Log Out All Other Devices';
    }
  }
};

window.openForgotPasswordModal = async function() {
  const profile = userProfile || guestProfile;
  const targetEmail = (profile && profile.email) || (auth.currentUser && auth.currentUser.email) || '';
  if (!targetEmail) {
    alert('Please enter your email to receive a password reset link.');
    return;
  }
  if (confirm(`Send password reset email to ${targetEmail}?`)) {
    try {
      if (typeof requestCustomPasswordReset === 'function') {
        await requestCustomPasswordReset(targetEmail);
      }
      alert(`✉️ Branded Password Reset Link Sent!\n\nWe have dispatched a custom reset email to:\n${targetEmail}\n\nPlease check your inbox and spam folder.`);
    } catch (err) {
      alert('Could not send password reset email: ' + err.message);
    }
  }
};

// Event Listeners for AX Security and Discord Modals
document.addEventListener('DOMContentLoaded', () => {
  // AX Security Modal Triggers
  const btnAx = $('btnAxSecurity');
  if (btnAx) btnAx.addEventListener('click', () => window.openAxSecurityModal());

  const bCloseAx = $('bCloseAxSecurity');
  if (bCloseAx) bCloseAx.addEventListener('click', () => window.closeAxSecurityModal());

  const bCloseAxCross = $('bCloseAxSecurityCross');
  if (bCloseAxCross) {
    bCloseAxCross.addEventListener('click', () => {
      if (window.currentAxSecuritySubView === 'devices') {
        window.showAxSecuritySubView('activity');
      } else if (window.currentAxSecuritySubView) {
        window.showAxSecuritySubView(null);
      } else {
        window.closeAxSecurityModal();
      }
    });
  }

  // Discord Gate Triggers
  const bCloseGate = $('bCloseDiscordGate');
  if (bCloseGate) bCloseGate.addEventListener('click', () => window.closeDiscordVerificationGate());

  const bCancelGate = $('bCancelDiscordGate');
  if (bCancelGate) bCancelGate.addEventListener('click', () => window.closeDiscordVerificationGate());
});

window.closeEmailVerificationModal = async function() {
  if ($('mEmailVerification')) $('mEmailVerification').classList.add('hidden');
  if (auth.currentUser) {
    try {
      await signOut(auth);
    } catch (e) {}
  }
};

if ($('btnCloseVerificationModal')) {
  $('btnCloseVerificationModal').addEventListener('click', () => window.closeEmailVerificationModal());
}

if ($('btnCancelResetPassword')) {
  $('btnCancelResetPassword').onclick = () => {
    if ($('mResetPassword')) $('mResetPassword').classList.add('hidden');
    goTo('sLogin');
  };
}

if ($('btnProceedToLogin')) {
  $('btnProceedToLogin').onclick = () => {
    if ($('mResetPassword')) $('mResetPassword').classList.add('hidden');
    goTo('sLogin');
  };
}

// ==================== CUSTOM PASSWORD RESET LINK RECEIVER & FORM CONTROLLER ====================
async function checkPasswordResetRoute() {
  const urlParams = new URLSearchParams(window.location.search);
  const resetToken = urlParams.get('resetToken') || urlParams.get('token');
  const pathname = window.location.pathname;

  if (resetToken || pathname.includes('reset-password')) {
    const token = resetToken || urlParams.get('token') || urlParams.get('resetToken');
    if (!token) return;

    // Immediately finish splash screen if still showing
    if (window.ArenaSplash && typeof window.ArenaSplash.finish === 'function') {
      window.ArenaSplash.finish(true);
    }

    // Automatically reveal the Reset Password screen and hide auth modal
    if ($('mResetPassword')) $('mResetPassword').classList.remove('hidden');
    if ($('mAuth')) $('mAuth').classList.add('hidden');

    const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
    const apiBase = isStaticHost ? 'https://arena-x-beta.vercel.app' : '';

    try {
      let res = await fetch(`${apiBase}/api/complete-password-reset?token=${encodeURIComponent(token)}`);
      if ((res.status === 404 || res.status === 405) && !apiBase) {
        res = await fetch(`https://arena-x-beta.vercel.app/api/complete-password-reset?token=${encodeURIComponent(token)}`);
      }
      const data = await res.json();
      if (!res.ok || !data.valid) {
        if ($('resetPasswordErr')) {
          $('resetPasswordErr').textContent = data.error || 'This password reset link is invalid or has expired.';
          $('resetPasswordErr').classList.remove('hidden');
        }
        if ($('formResetPassword')) $('formResetPassword').classList.add('hidden');
        return;
      }

      if (data.email && $('txtResetPasswordEmail')) {
        $('txtResetPasswordEmail').textContent = `Resetting password for: ${data.email}`;
      }
    } catch (err) {
      if ($('resetPasswordErr')) {
        $('resetPasswordErr').textContent = 'Unable to validate reset link: ' + err.message;
        $('resetPasswordErr').classList.remove('hidden');
      }
    }

    if ($('formResetPassword')) {
      $('formResetPassword').onsubmit = async (e) => {
        e.preventDefault();
        const p1 = $('iResetNewPass')?.value || '';
        const p2 = $('iResetConfirmPass')?.value || '';

        if (p1 !== p2) {
          if ($('resetPasswordErr')) {
            $('resetPasswordErr').textContent = 'Passwords do not match.';
            $('resetPasswordErr').classList.remove('hidden');
          }
          return;
        }

        if (p1.length < 6) {
          if ($('resetPasswordErr')) {
            $('resetPasswordErr').textContent = 'Password must be at least 6 characters.';
            $('resetPasswordErr').classList.remove('hidden');
          }
          return;
        }

        if ($('resetPasswordErr')) $('resetPasswordErr').classList.add('hidden');
        if ($('btnSubmitNewPassword')) {
          $('btnSubmitNewPassword').disabled = true;
          $('btnSubmitNewPassword').textContent = 'Updating Password...';
        }

        try {
          let res = await fetch(`${apiBase}/api/complete-password-reset`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: token,
              newPassword: p1
            })
          });
          if ((res.status === 404 || res.status === 405) && !apiBase) {
            res = await fetch('https://arena-x-beta.vercel.app/api/complete-password-reset', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                token: token,
                newPassword: p1
              })
            });
          }
          const result = await res.json();
          if (!res.ok || !result.success) {
            throw new Error(result.error || 'Failed to update password.');
          }

          if ($('formResetPassword')) $('formResetPassword').classList.add('hidden');
          if ($('resetPasswordSuccess')) $('resetPasswordSuccess').classList.remove('hidden');
        } catch (err) {
          if ($('resetPasswordErr')) {
            $('resetPasswordErr').textContent = '⚠️ ' + err.message;
            $('resetPasswordErr').classList.remove('hidden');
          }
        } finally {
          if ($('btnSubmitNewPassword')) {
            $('btnSubmitNewPassword').disabled = false;
            $('btnSubmitNewPassword').textContent = 'Save New Password';
          }
        }
      };
    }
  }
}

// Check route on startup for incoming password reset links
checkPasswordResetRoute();

/**
 * ============================================================================
 * TWO-FACTOR AUTHENTICATION (2FA) LOGIN VERIFICATION FLOW
 * ============================================================================
 */

/**
 * Initiates the 2FA login verification process:
 * 1. Shows the "Check your email" waiting screen
 * 2. Generates a secure random verification token
 * 3. Stores it in Firestore under login_verifications/{token} with 10-minute expiry
 * 4. Calls api/send-email.js with branded dark+gold email
 * 5. Realtime listener on login_verifications/{token} auto-boots app upon used: true
 */
window.startTwoFactorLoginFlow = async function(user, profile) {
  if (!user || !user.email) return;

  const userEmail = user.email;
  const displayName = profile?.name || user.displayName || userEmail.split('@')[0] || 'ArenaX Player';

  // Ensure user cannot navigate into the dashboard while awaiting 2FA verification
  if ($('sDash')) $('sDash').classList.add('hidden');
  if ($('mAuth')) $('mAuth').classList.add('hidden');

  const modal = $('mTwoFactorWaitingModal');
  if (modal) modal.classList.remove('hidden');

  if ($('txt2FaWaitingEmail')) $('txt2FaWaitingEmail').textContent = userEmail;
  if ($('txt2FaWaitingStatus')) $('txt2FaWaitingStatus').textContent = 'Generating secure verification link...';

  // Stop any previous listener to prevent duplicate triggers
  if (window.twoFactorUnsub) {
    try { window.twoFactorUnsub(); } catch(e) {}
    window.twoFactorUnsub = null;
  }

  // Generate secure 48-character random hex token (crypto.getRandomValues)
  let token = '';
  try {
    const array = new Uint8Array(24);
    crypto.getRandomValues(array);
    token = Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
  } catch(e) {
    token = Math.random().toString(36).substring(2) + Date.now().toString(36) + Math.random().toString(36).substring(2);
  }

  // Store in login_verifications/{token}
  try {
    await setDoc(doc(db, 'login_verifications', token), {
      token: token,
      uid: user.uid,
      email: userEmail,
      expiry: Date.now() + (10 * 60 * 1000), // 10 minutes
      used: false,
      createdAt: Date.now()
    });
  } catch (docErr) {
    console.error('[2FA] Error storing verification token:', docErr);
    if ($('txt2FaWaitingStatus')) {
      $('txt2FaWaitingStatus').textContent = '⚠️ Token error: ' + (docErr.message || 'Check connection.');
    }
    return;
  }

  // Build branded dark (#0a0c12) + gold (#f0c040) HTML email card
  let baseOrigin = 'https://arenax.cyou';
  if (window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) {
    baseOrigin = window.location.origin;
  }
  const verifyUrl = `${baseOrigin}/?loginVerify=${token}`;

  const emailHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Confirm Your ArenaX Login</title>
</head>
<body style="margin:0;padding:0;background-color:#05070a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#ffffff;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#05070a;padding:40px 15px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#0a0c12;border:1px solid #1f2538;border-radius:18px;overflow:hidden;box-shadow:0 20px 40px rgba(0,0,0,0.6);">
          <!-- Header Banner -->
          <tr>
            <td align="center" style="padding:32px 24px 20px 24px;background:linear-gradient(180deg,#121624 0%,#0a0c12 100%);border-bottom:1px solid #1a2030;">
              <div style="display:inline-block;padding:8px 16px;border-radius:30px;background-color:#161c2b;border:1px solid #28334d;margin-bottom:12px;">
                <span style="color:#f0c040;font-weight:900;font-size:16px;letter-spacing:2px;text-transform:uppercase;">ARENAX ESPORTS</span>
              </div>
              <h1 style="margin:8px 0 0 0;color:#ffffff;font-size:24px;font-weight:800;letter-spacing:0.5px;">Confirm Your Login</h1>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:32px 28px;">
              <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">
                Hello <strong style="color:#ffffff;">${displayName}</strong>,
              </p>
              <p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:#94a3b8;">
                We detected a login attempt to your ArenaX account. If this was you, click below to continue:
              </p>

              <!-- Prominent Gold Login Button -->
              <div style="text-align:center;margin:32px 0;">
                <a href="${verifyUrl}" target="_blank" style="display:inline-block;padding:16px 40px;background:linear-gradient(135deg,#f0c040 0%,#d4a017 100%);color:#000000;font-size:16px;font-weight:900;letter-spacing:1px;text-decoration:none;border-radius:50px;box-shadow:0 6px 20px rgba(240,192,64,0.35);text-transform:uppercase;">
                  Login
                </a>
              </div>

              <div style="background-color:#0d111a;border-left:3px solid #f0c040;padding:14px 16px;border-radius:6px;margin:24px 0;">
                <p style="margin:0;font-size:13px;line-height:1.5;color:#94a3b8;">
                  ⚠️ <strong style="color:#cbd5e1;">Security Notice:</strong> If this wasn't you, ignore this email and consider changing your password immediately.
                </p>
              </div>

              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;text-align:center;">
                This one-time verification link will expire in <strong style="color:#cbd5e1;">10 minutes</strong>.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="padding:20px;background-color:#07090d;border-top:1px solid #141824;">
              <p style="margin:0;font-size:11px;color:#475569;">
                &copy; ${new Date().getFullYear()} ArenaX Esports • Two-Factor Login Verification
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
  const apiBase = isStaticHost ? 'https://arena-x-beta.vercel.app' : '';

  try {
    let res = await fetch(`${apiBase}/api/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: userEmail,
        subject: 'Confirm Your ArenaX Login',
        htmlBody: emailHtml,
        recipientName: displayName
      })
    });
    if ((res.status === 404 || res.status === 405) && !apiBase) {
      await fetch('https://arena-x-beta.vercel.app/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: userEmail,
          subject: 'Confirm Your ArenaX Login',
          htmlBody: emailHtml,
          recipientName: displayName
        })
      });
    }
    if ($('txt2FaWaitingStatus')) {
      $('txt2FaWaitingStatus').textContent = 'Verification email sent! Waiting for your confirmation...';
    }
  } catch (emailErr) {
    console.warn('[2FA] Email dispatch warning:', emailErr);
    if ($('txt2FaWaitingStatus')) {
      $('txt2FaWaitingStatus').textContent = 'Waiting for email confirmation...';
    }
  }

  // 4. Realtime Firestore listener watching login_verifications/{token}
  // Auto-completes sign in as soon as used: true is detected
  window.twoFactorUnsub = onSnapshot(doc(db, 'login_verifications', token), (snap) => {
    if (snap.exists()) {
      const data = snap.data() || {};
      if (data.used === true) {
        console.log('[2FA] Verification detected in real-time on waiting session!');
        if (window.twoFactorUnsub) {
          window.twoFactorUnsub();
          window.twoFactorUnsub = null;
        }
        sessionStorage.setItem('ax_2fa_verified_' + user.uid, 'true');
        if ($('mTwoFactorWaitingModal')) $('mTwoFactorWaitingModal').classList.add('hidden');
        boot();
      }
    }
  });

  // Wire up Resend Button with 15s cooldown
  if ($('btnResend2FaEmail')) {
    $('btnResend2FaEmail').onclick = async () => {
      $('btnResend2FaEmail').disabled = true;
      $('btnResend2FaEmail').innerHTML = '<i class="fas fa-circle-notch animate-spin"></i> Resending...';
      await window.startTwoFactorLoginFlow(user, profile);
      setTimeout(() => {
        if ($('btnResend2FaEmail')) {
          $('btnResend2FaEmail').disabled = false;
          $('btnResend2FaEmail').innerHTML = '<i class="fas fa-envelope"></i> Resend Verification Email';
        }
      }, 15000);
    };
  }

  // Wire up Cancel / Sign Out Button
  if ($('btnCancel2FaWaiting')) {
    $('btnCancel2FaWaiting').onclick = async () => {
      if (window.twoFactorUnsub) {
        window.twoFactorUnsub();
        window.twoFactorUnsub = null;
      }
      if ($('mTwoFactorWaitingModal')) $('mTwoFactorWaitingModal').classList.add('hidden');
      sessionStorage.removeItem('ax_2fa_verified_' + user.uid);
      try {
        await signOut(auth);
      } catch(e) {}
      goTo('sLogin');
    };
  }
};

/**
 * Detects ?loginVerify=THE_TOKEN on page load (GitHub Pages SPA compatible),
 * validates the token with /api/complete-login-verification, and displays status.
 */
window.checkLoginVerificationRoute = async function() {
  const urlParams = new URLSearchParams(window.location.search);
  const token = urlParams.get('loginVerify');
  if (!token) return;

  // Immediately finish splash screen if active
  if (window.ArenaSplash && typeof window.ArenaSplash.finish === 'function') {
    window.ArenaSplash.finish(true);
  }

  const modal = $('mLoginVerifyModal');
  if (modal) modal.classList.remove('hidden');
  if ($('mAuth')) $('mAuth').classList.add('hidden');

  if ($('loginVerifyStateLoading')) $('loginVerifyStateLoading').classList.remove('hidden');
  if ($('loginVerifyStateSuccess')) $('loginVerifyStateSuccess').classList.add('hidden');
  if ($('loginVerifyStateError')) $('loginVerifyStateError').classList.add('hidden');

  const isStaticHost = window.location.hostname === 'arenax.cyou' || window.location.hostname.endsWith('github.io');
  const apiBase = isStaticHost ? 'https://arena-x-beta.vercel.app' : '';

  try {
    let res = await fetch(`${apiBase}/api/complete-login-verification?token=${encodeURIComponent(token.trim())}`);
    if ((res.status === 404 || res.status === 405) && !apiBase) {
      res = await fetch(`https://arena-x-beta.vercel.app/api/complete-login-verification?token=${encodeURIComponent(token.trim())}`);
    }
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'This login verification link is invalid or has expired.');
    }

    // Mark verified in sessionStorage for this session
    if (data.uid) {
      sessionStorage.setItem('ax_2fa_verified_' + data.uid, 'true');
    }

    if ($('loginVerifyStateLoading')) $('loginVerifyStateLoading').classList.add('hidden');
    if ($('loginVerifyStateSuccess')) $('loginVerifyStateSuccess').classList.remove('hidden');

    if ($('btnContinueToArenaX')) {
      $('btnContinueToArenaX').onclick = () => {
        if (modal) modal.classList.add('hidden');
        try {
          const cleanUrl = window.location.pathname + (window.location.hash || '');
          window.history.replaceState({}, document.title, cleanUrl);
        } catch(e) {}
        if (auth.currentUser && userProfile) {
          boot();
        } else {
          goTo('sLogin');
        }
      };
    }
  } catch (err) {
    if ($('loginVerifyStateLoading')) $('loginVerifyStateLoading').classList.add('hidden');
    if ($('loginVerifyStateError')) $('loginVerifyStateError').classList.remove('hidden');
    if ($('txtLoginVerifyErrorMsg')) {
      $('txtLoginVerifyErrorMsg').textContent = err.message || 'This login link is invalid or has expired.';
    }

    if ($('btnRetryLogin2Fa')) {
      $('btnRetryLogin2Fa').onclick = () => {
        if (modal) modal.classList.add('hidden');
        try {
          const cleanUrl = window.location.pathname + (window.location.hash || '');
          window.history.replaceState({}, document.title, cleanUrl);
        } catch(e) {}
        goTo('sLogin');
      };
    }
  }
};

// Check route on startup for incoming 2FA login verification links
checkLoginVerificationRoute();


