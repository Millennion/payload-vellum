/**
 * Vellum's own admin texts, in English and German, under the `vellum` key of
 * Payload's translations. The plugin adds them to the config; a project's
 * own `i18n.translations` override them. Where Payload has a fitting text of
 * its own (`general:moveUp`), Vellum uses that instead; some only stand in
 * where Payload 3 lacks Payload 4's text.
 */
export const translations = {
  de: {
    vellum: {
      /** The row toolbar's add button: the new row comes next, below or to the right. */
      addAfter: 'Danach hinzufügen',
      /** The row toolbar's grip, as Payload 4's `general:dragToMove`, which Payload 3 lacks. */
      dragToMove: 'Zum Verschieben ziehen',
    },
  },
  en: {
    vellum: {
      addAfter: 'Add After',
      dragToMove: 'Drag to move',
    },
  },
}

export type VellumTexts = (typeof translations)['en']['vellum']
