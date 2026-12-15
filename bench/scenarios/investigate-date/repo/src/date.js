const pad = (value) => String(value).padStart(2, '0')

export function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth())}-${pad(date.getDate())}`
}
