// No authenticated pages, credentials or photos are cached in this worker.
self.addEventListener("push", (event) => {
  const update = event.data?.json() || {};
  const descriptions = {
    messages: "You have a new job message.",
    billing: "There is an update from Sleak Fix.",
    visits: "Your booking or work has been updated.",
    prices: "There is a price update.",
    leads: "New work is available near you.",
  };
  event.waitUntil(self.registration.showNotification("Sleak Fix", { body: descriptions[update.kind] || "Check your inbox.", tag: "sleak-" + update.kind, data: update.path }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = ["/admin", "/account", "/staff"].includes(event.notification.data) ? event.notification.data : "/account";
  event.waitUntil(clients.openWindow(path + "?inbox=1"));
});
