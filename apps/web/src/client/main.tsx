import React from 'react';
import { createRoot } from 'react-dom/client';
import { ApexDataClient, WorkerHttpTransport } from '@apextelemetry/core';
import { ApexApp, defaultWebPlatformBridge } from '@apextelemetry/ui';
import '@apextelemetry/ui/styles.css';

const client = new ApexDataClient(new WorkerHttpTransport(''));

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ApexApp client={client} platform={defaultWebPlatformBridge} />
  </React.StrictMode>
);
