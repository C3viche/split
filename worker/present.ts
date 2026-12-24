// Values read from a record that is checked once and then trusted. These say what the type cannot:
// an optional field may hold nothing, and a stored one may hold null.
/** True unless the value is undefined. */
export const defined = (value: unknown) => value !== undefined
/** True unless the value is undefined or null. */
export const present = (value: unknown) => value != null
