'use strict';
/* A light tap of vibration when you play or discard a card (phone apps only). */
(function () {
  const haptics = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
  if (!haptics) return;
  const card = ui.card;
  ui.card = function (id) {
    if (game && game.pendingHuman) haptics.impact({ style: 'LIGHT' }).catch(function () {});
    return card.call(ui, id);
  };
})();
