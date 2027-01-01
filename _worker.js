// Worker entry for Sites: serve the static app files.
export default {
    async fetch(request, env) {
        return env.ASSETS.fetch(request);
    }
};
