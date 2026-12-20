// node_modules/.nitro/vite/services/ssr/assets/worker-client-BtT9pMHM.js
function createUnblurWorker() {
	return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
}
export { createUnblurWorker };
