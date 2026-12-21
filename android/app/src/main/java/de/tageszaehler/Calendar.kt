package de.tageszaehler

import java.time.*
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

val units = listOf("years", "months", "weeks", "days", "hours", "minutes", "seconds")
val plurals = listOf("Jahre", "Monate", "Wochen", "Tage", "Stunden", "Minuten", "Sekunden")
val singles = listOf("Jahr", "Monat", "Woche", "Tag", "Stunde", "Minute", "Sekunde")
val motifs = listOf("sea", "party", "show", "alps", "flora", "city", "study", "plain")
val colors = listOf("purple", "blue", "green", "orange")
val themes = listOf("system", "light", "dark")
val views = listOf("cards", "compact")
val german: DateTimeFormatter = DateTimeFormatter.ofPattern("d. MMM yyyy", Locale.GERMAN)

fun String.asDate() = LocalDate.parse(this).also { require(it.year in 1..9999) }

fun String.displayDate() = runCatching { asDate().format(german) }.getOrDefault(this)

data class Prefs(
    val theme: String = "system",
    val color: String = "purple",
    val view: String = "cards",
) {
    fun json(): JSONObject = JSONObject().put("theme", theme).put("color", color).put("view", view)
}

data class Moment(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val date: String = "",
    val time: String = "",
    val yearly: Boolean = false,
    val ref: String = "",
    val desc: String = "",
    val selected: List<String> = listOf("days"),
    val art: String = "plain",
    val img: String = "",
    val zone: String = ZoneId.systemDefault().id,
    val later: Boolean = false,
) {
    val timed
        get() = time.isNotEmpty()

    val kind
        get() = if (timed) "timed" else "all-day"

    fun zoneId(): ZoneId = if (timed) ZoneId.of(zone) else ZoneId.systemDefault()

    fun local(d: LocalDate) =
        LocalDateTime.of(d, if (timed) LocalTime.parse(time) else LocalTime.MIDNIGHT)

    fun offsets() = zoneId().rules.getValidOffsets(local(date.asDate()))

    fun validate(): Moment {
        require(id.length in 1..128 && id.none { it == '\n' || it == '\r' }) {
            "Ungültige Kennung."
        }
        require(name.isNotBlank() && name.length <= 200) {
            "Gib einen Namen mit höchstens 200 Zeichen ein."
        }
        require(runCatching { date.asDate() }.isSuccess) { "Wähle ein gültiges Datum." }
        require(desc.length <= 4000) { "Höchstens 4.000 Zeichen für die Beschreibung." }
        require(selected.isNotEmpty() && units.containsAll(selected)) {
            "Wähle mindestens eine Zeiteinheit aus."
        }
        require(ref.isBlank() || !yearly) { "Entferne zuerst das Referenzdatum." }
        require(ref.isEmpty() || runCatching { ref.asDate() < date.asDate() }.getOrDefault(false)) {
            "Das Referenzdatum muss vor dem Ereignis liegen."
        }
        require(!timed || time.matches(Regex("""\d\d:\d\d(:\d\d)?""")) && offsets().isNotEmpty()) {
            "Diese Uhrzeit gibt es wegen der Zeitumstellung nicht."
        }
        require(art in motifs) { "Unbekanntes Motiv." }
        require(
            img.isEmpty() ||
                validUrl(img) ||
                (img.length <= 3500000 &&
                    Regex(
                            "^data:image/(jpeg|webp|png|gif);base64,(/9j/|UklGR|iVBORw0KGgo|R0lGOD)[a-zA-Z0-9+/]+=*$"
                        )
                        .matches(img))
        ) {
            "Ungültiges Bild."
        }
        return copy(name = name.trim(), selected = units.filter { it in selected })
    }

    fun json() =
        JSONObject()
            .put("id", id)
            .put("name", name)
            .put("date", date)
            .put("time", time)
            .put("kind", kind)
            .put("recurrence", if (yearly) "yearly" else "none")
            .put("refDate", ref)
            .put("desc", desc)
            .put("units", JSONArray(selected))
            .put("art", art)
            .put("img", img)
            .put("timeZone", if (timed) zone else "")
            .put("disambiguation", if (!timed) "" else if (later) "later" else "earlier")

    fun occurrence(now: Instant = Instant.now()): Occurrence {
        val origin = date.asDate()
        val here = now.atZone(zoneId())
        // All-day durations live on a uniform calendar, independent of DST.
        val current = if (timed) here else here.toLocalDate().atStartOfDay(ZoneOffset.UTC)
        fun point(year: Int): ZonedDateTime {
            val d = origin.withYear(year)
            if (!timed) return d.atStartOfDay(ZoneOffset.UTC)
            val t = local(d).atZone(zoneId())
            return if (later) t.withLaterOffsetAtOverlap() else t
        }
        var year = if (yearly) maxOf(here.year, origin.year) else origin.year
        var target = point(year)
        fun past() = if (timed) !target.isAfter(current) else target.isBefore(current)
        if (yearly && past()) target = point(++year)
        val start =
            when {
                yearly -> point(year - 1)
                ref.isNotEmpty() -> ref.asDate().atStartOfDay(current.zone)
                else -> null
            }
        val progress = start?.let {
            (Duration.between(it, current).toMillis().toDouble() /
                    Duration.between(it, target).toMillis())
                .coerceIn(0.0, 1.0)
                .toFloat()
        }
        return Occurrence(this, current, target, past(), !timed && target == current, progress)
    }
}

fun validUrl(s: String) = runCatching {
    val u = java.net.URI(s)
    u.scheme == "https" && !u.host.isNullOrEmpty() && u.userInfo == null && s.length <= 4096
}
    .getOrDefault(false)

data class Occurrence(
    val e: Moment,
    val current: ZonedDateTime,
    val target: ZonedDateTime,
    val past: Boolean,
    val today: Boolean,
    val progress: Float?,
) {
    val sort
        get() =
            if (e.timed) target.toInstant()
            else target.toLocalDate().atStartOfDay(ZoneId.systemDefault()).toInstant()

    fun dateLabel() =
        target.format(german) +
            (if (e.timed) " · " + target.toLocalTime().toString() + " Uhr" else "") +
            (if (e.yearly) " · Jährlich" else "")

    fun count(): String =
        (if (today) "Heute · " else if (past) "Seit " else "Noch ") +
            durationText(current, target, e.selected, past)
}

fun ordered(events: List<Moment>, now: Instant) =
    events
        .map { it.occurrence(now) }
        .sortedWith(
            compareBy<Occurrence> { it.past }
                .thenBy { if (it.past) -it.sort.epochSecond else it.sort.epochSecond }
                .thenBy { it.e.name }
        )

fun difference(a: ZonedDateTime, b: ZonedDateTime, selected: List<String>): Map<String, Long> {
    var start = minOf(a, b)
    val end = maxOf(a, b)
    val result = linkedMapOf<String, Long>()
    for ((i, step) in
        listOf(ChronoUnit.YEARS, ChronoUnit.MONTHS, ChronoUnit.WEEKS, ChronoUnit.DAYS)
            .withIndex()) {
        if (units[i] !in selected) continue
        val days = ChronoUnit.DAYS.between(start.toLocalDate(), end.toLocalDate())
        val years = (end.year - start.year).toLong()
        var n =
            when (i) {
                0 -> years
                1 -> years * 12 + end.monthValue - start.monthValue
                2 -> days / 7
                else -> days
            }
        while (n > 0 && start.plus(n, step).isAfter(end)) n--
        start = start.plus(n, step)
        result[units[i]] = n
    }
    var secs = Duration.between(start, end).seconds
    listOf(3600, 60, 1).forEachIndexed { i, step ->
        if (units[i + 4] in selected) {
            result[units[i + 4]] = secs / step
            secs %= step
        }
    }
    return result
}

fun durationText(
    a: ZonedDateTime,
    b: ZonedDateTime,
    selected: List<String>,
    past: Boolean = false,
) =
    difference(a, b, selected).entries.joinToString("  ") { (unit, n) ->
        val i = units.indexOf(unit)
        val label =
            if (n == 1L) singles[i]
            else if (past && i < 4) listOf("Jahren", "Monaten", "Wochen", "Tagen")[i]
            else plurals[i]
        "$n $label"
    }

fun readMoment(o: JSONObject, validate: Boolean = true): Moment {
    fun str(k: String, default: String = "") = if (o.has(k)) o.get(k) as String else default
    val array = o.getJSONArray("units")
    val time = str("time")
    val dis = str("disambiguation")
    val recurrence = str("recurrence", "none")
    require(recurrence in listOf("yearly", "none") && dis in listOf("", "earlier", "later"))
    val e =
        Moment(
            o.optString("id", UUID.randomUUID().toString()),
            str("name"),
            str("date"),
            time,
            recurrence == "yearly",
            str("refDate"),
            str("desc"),
            List(array.length()) { array.getString(it) },
            str("art", "plain"),
            if (o.isNull("img")) "" else str("img"),
            str("timeZone").ifEmpty { ZoneId.systemDefault().id },
            dis == "later",
        )
    require(str("kind", e.kind) == e.kind)
    return if (validate) e.validate() else e
}

data class CollectionData(
    val events: List<Moment>,
    val prefs: Prefs? = null,
    val invalid: Int = 0,
) {
    fun json(): JSONObject {
        val arr = JSONArray(events.map { it.json() })
        return if (prefs == null) JSONObject().put("schemaVersion", 4).put("events", arr)
        else
            JSONObject()
                .put("format", "tageszaehler-backup")
                .put("version", 3)
                .put("createdAt", Instant.now().toString())
                .put("data", JSONObject().put("preferences", prefs.json()).put("events", arr))
    }
}

fun parseData(text: String, salvage: Boolean = false): CollectionData {
    val raw = text.trim().removePrefix("\uFEFF")
    var prefs: Prefs? = null
    val array =
        if (raw.startsWith("[")) JSONArray(raw)
        else {
            val o = JSONObject(raw)
            if (o.optString("format") == "tageszaehler-backup") {
                require(o.getInt("version") in 1..3)
                val data = o.getJSONObject("data")
                val p = data.getJSONObject("preferences")
                prefs = Prefs(p.getString("theme"), p.getString("color"), p.getString("view"))
                require(prefs.theme in themes && prefs.color in colors && prefs.view in views)
                data.getJSONArray("events")
            } else {
                require(o.getInt("schemaVersion") in 3..4)
                o.getJSONArray("events")
            }
        }
    require(array.length() <= 1000)
    val ids = hashSetOf<String>()
    val events =
        (0 until array.length()).mapNotNull { index ->
            runCatching { readMoment(array.getJSONObject(index)).also { require(ids.add(it.id)) } }
                .getOrElse { if (!salvage) throw it else null }
        }
    require(events.isNotEmpty() || array.length() == 0)
    return CollectionData(events, prefs, array.length() - events.size)
}

fun samples(): List<Moment> {
    val day = LocalDate.now()
    val names =
        listOf(
            "Amalfiküste",
            "Leas Geburtstag",
            "Open-Air-Konzert",
            "Wandern in Tirol",
            "Unser Jahrestag",
            "London-Trip",
            "Studienabschluss",
        )
    return listOf(12, 24, 39, 63, 94, -16, -128).mapIndexed { i, n ->
        val yearly = i == 1 || i == 4
        Moment(
            "demo-" + motifs[i],
            names[i],
            day.plusDays(n.toLong()).minusYears(if (yearly) 6L else 0L).toString(),
            when (i) {
                0 -> "10:30"
                2 -> "19:30"
                else -> ""
            },
            yearly,
            art = motifs[i],
            selected = if (i == 0) units.drop(3) else listOf("days"),
        )
    }
}

fun calendarFile(events: List<Moment>): String {
    fun escape(s: String) =
        s.replace("\\", "\\\\")
            .replace("\r", "")
            .replace("\n", "\\n")
            .replace(";", "\\;")
            .replace(",", "\\,")
    val stamp = DateTimeFormatter.ofPattern("uuuuMMdd'T'HHmmss'Z'").withZone(ZoneOffset.UTC)
    val lines =
        mutableListOf(
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Tageszaehler//DE",
            "CALSCALE:GREGORIAN",
        )
    for (e in events) {
        val date = e.date.replace("-", "")
        lines +=
            listOf(
                "BEGIN:VEVENT",
                "UID:" + escape(e.id) + "@tageszaehler",
                "DTSTAMP:" + stamp.format(Instant.now()),
                "SUMMARY:" + escape(e.name),
            )
        if (e.desc.isNotEmpty()) lines += "DESCRIPTION:" + escape(e.desc)
        lines +=
            when {
                !e.timed -> "DTSTART;VALUE=DATE:$date"
                e.yearly ->
                    "DTSTART;TZID=" +
                        e.zone +
                        ":" +
                        date +
                        "T" +
                        e.time.replace(":", "").padEnd(6, '0')
                else -> "DTSTART:" + stamp.format(e.occurrence().target)
            }
        if (e.yearly)
            lines +=
                "RRULE:FREQ=YEARLY" +
                    (if (e.date.endsWith("02-29")) ";BYMONTH=2;BYMONTHDAY=-1" else "")
        lines += "END:VEVENT"
    }
    lines += "END:VCALENDAR"
    return buildString {
        for (line in lines) {
            var bytes = 0
            for (cp in line.codePoints().toArray()) {
                val s = String(Character.toChars(cp))
                val size = s.toByteArray().size
                if (bytes + size > 75) {
                    append("\r\n ")
                    bytes = 1
                }
                append(s)
                bytes += size
            }
            append("\r\n")
        }
    }
}
