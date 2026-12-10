// Messages exchanged between the UI thread and the engine worker.
export type WorkerRequest = { id: number; type: 'ping'; payload: string };
export type WorkerResponse = { id: number; type: 'pong'; payload: string };
