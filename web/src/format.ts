export function distanceText(meters: number) {
    return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function durationText(seconds: number) {
    const minutes = Math.max(1, Math.round(seconds / 60));
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// "4:30 PM", or "Tue 4:30 PM" when it isn't today.
export function timeText(time: string | Date) {
    const date = new Date(time);
    const isToday = date.toDateString() === new Date().toDateString();
    return date.toLocaleString([], { weekday: isToday ? undefined : "short", hour: "numeric", minute: "2-digit" });
}

export function deadlineText(deadline: string, secondsLate: number) {
    if (secondsLate <= 0) return `In time for your ${timeText(deadline)} deadline.`;
    return `${durationText(secondsLate)} too late for your ${timeText(deadline)} deadline.`;
}
