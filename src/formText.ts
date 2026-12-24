/** The text of a form field; a missing field, or a file where text was expected, reads as empty. */
export function formText(value: FormDataEntryValue | null | undefined): string {
    return typeof value === 'string' ? value : ''
}
