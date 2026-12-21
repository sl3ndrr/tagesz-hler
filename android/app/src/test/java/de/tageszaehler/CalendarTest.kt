package de.tageszaehler

import java.time.*
import org.junit.Assert.*
import org.junit.Test

class CalendarTest {
    private val zone = "Europe/Berlin"
    private val e = Moment(name = "Test", date = "2024-02-29", yearly = true, zone = zone)

    @Test
    fun leap() {
        val x = e.occurrence(Instant.parse("2025-01-21T11:00:00Z"))
        assertEquals("2025-02-28", x.target.toLocalDate().toString())
        assertTrue(x.progress!! in .8f..1f)
        assertTrue(calendarFile(listOf(e)).contains("BYMONTHDAY=-1"))
    }

    @Test
    fun transition() {
        val spring = e.copy(date = "2026-03-29", time = "02:30")
        assertTrue(runCatching { spring.validate() }.isFailure)
        val autumn = spring.copy(date = "2026-10-25")
        assertEquals(2, autumn.offsets().size)
        val now = Instant.parse("2026-10-24T11:00:00Z")
        assertEquals(
            3600L,
            Duration.between(
                    autumn.occurrence(now).target,
                    autumn.copy(later = true).occurrence(now).target,
                )
                .seconds,
        )
    }

    @Test
    fun unitsAndRollover() {
        val base = Instant.parse("2026-12-01T10:00:00Z")
        val item = e.copy(yearly = false, date = "2026-12-01", time = "11:00:01")
        assertFalse(item.occurrence(base).past)
        assertTrue(item.occurrence(base.plusSeconds(1)).past)
        assertEquals(
            3601L,
            difference(
                base.atZone(ZoneOffset.UTC),
                base.plusSeconds(3601).atZone(ZoneOffset.UTC),
                listOf("seconds"),
            )["seconds"],
        )
    }

    @Test
    fun exchange() {
        val file = CollectionData(listOf(e), Prefs())
        assertEquals(
            file.copy(events = listOf(e.copy(zone = ZoneId.systemDefault().id))),
            parseData(file.json().toString()),
        )
        assertTrue(runCatching { parseData("[{}]") }.isFailure)
        val legacy = """[{"id":"old","date":"2026-04-04","name":"April","units":["days"],"img":null}]"""
        assertEquals("", parseData(legacy).events.single().img)
    }
}
