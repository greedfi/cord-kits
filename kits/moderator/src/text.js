export function cleanText(text, max = 400) {
  return String(text ?? '')
    .replace(/@(everyone|here)/gi, '@ $1')
    .replace(/```/g, "'''")
    .trim()
    .slice(0, max)
}

export function clip(text, max = 1900) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return `${value.slice(0, max - 1)}…`
}
