export function claimLabel(key, lie, language = 'fr') {
  if (!lie) return language === 'en' ? 'true' : 'vrai'
  if (key === 'spare') return language === 'en' ? 'broke the pact' : 'pacte rompu'
  return language === 'en' ? 'false' : 'faux'
}