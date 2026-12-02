import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Gives `bun test` a browser DOM (document, window, events) so UI tests can render App.
GlobalRegistrator.register();
