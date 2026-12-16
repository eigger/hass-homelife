// A furniture model has one resident anchor; a multi-seat piece also lists one
// anchor per seat in its own local coordinates. Without a seat number (older
// snapshots, one-seat furniture) or while lying down, the single anchor is used.
export function residentSeatAnchor(userData, seatIndex, lyingDown = false) {
  const anchor = userData?.residentAnchor;
  if (!anchor) return null;
  const seat = Number.isInteger(seatIndex) && !lyingDown ? userData.residentSeats?.[seatIndex] : null;
  return seat ?? anchor;
}
