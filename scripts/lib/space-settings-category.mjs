// Settings opens on its categories and keeps the other sections hidden: the browser proofs poll this expression until the one a button is in shows.
export const settingsCategoryShown = (button) => `(() => {
  const button = document.querySelector(${JSON.stringify(button)});
  const group = button?.closest("[data-settings-group]");
  if (!group?.hidden) return Boolean(button);
  (document.querySelector('[data-settings-page="' + group.dataset.settingsGroup + '"]') ?? document.querySelector(".settings-dock-back"))?.click();
  return false;
})()`;
