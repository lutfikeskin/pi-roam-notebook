import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { notebook } from "./plugin.ts";
export const Kernel = notebook.remote("kernel", {
  version: 1,
  params: { id: str({ max: 64 }) },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    request: method(obj({ body: str({ max: 524288 }) }), str({ max: 3145728 })),
  },
});
