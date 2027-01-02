/** The connection to this server. */
import remote from "@wcstack/state/features/remote";
import { installSync } from "@wcstack/sync/client";

// (in an app with more of them the server has written into the markup which room each state is in; else the address of the page says it)
installSync({ params: () => (document.querySelector("wcs-state[remote-url]") ? "" : location.search) });
export default remote;
