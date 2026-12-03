import React from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { ApexDataClient, TauriIpcTransport, type TauriInvokeFn } from '@apextelemetry/core';
import { ApexApp, defaultWebPlatformBridge, type PlatformBridge } from '@apextelemetry/ui';
import '@apextelemetry/ui/styles.css';

const tauriInvoke: TauriInvokeFn = <T,>(cmd: string, args?: Record<string, unknown>) =>
  invoke<T>(cmd, args);

const isTauriRuntime =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const desktopPlatformBridge: PlatformBridge = {
  target: 'desktop',
  label: 'TAURI DESKTOP · SQLITE',
  async exportFile(filename, content, mimeType) {
    if (isTauriRuntime) {
      await invoke<string>('export_telemetry_file', { filename, content });
      return;
    }
    await defaultWebPlatformBridge.exportFile(filename, content, mimeType);
  },
  async copyDeepLink(url) {
    await defaultWebPlatformBridge.copyDeepLink(url);
  },
  async notify(title, body) {
    if (isTauriRuntime) {
      await invoke<void>('send_native_alert', { title, body });
      return;
    }
    await defaultWebPlatformBridge.notify(title, body);
  },
  async updateTrayStatus(status) {
    if (isTauriRuntime) {
      await invoke<void>('update_tray_status', { status });
    }
  },
  async scheduleReminder(payload) {
    if (isTauriRuntime) {
      await invoke<void>('schedule_session_reminder', { reminder: payload });
    }
  },
};

const client = new ApexDataClient(new TauriIpcTransport(tauriInvoke));

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ApexApp client={client} platform={desktopPlatformBridge} />
  </React.StrictMode>
);
