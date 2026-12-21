@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
)

package de.tageszaehler

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.activity.*
import androidx.activity.compose.*
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.*
import androidx.core.content.edit
import java.time.*
import kotlinx.coroutines.*

@Composable
fun Sheet(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(start = 18.dp, end = 18.dp, top = 10.dp, bottom = 50.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

@Composable
fun Label(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
}

@Composable
fun Options(names: List<String>, selected: Int, change: (Int) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        names.forEachIndexed { i, name ->
            FilterChip(selected == i, onClick = { change(i) }, label = { Text(name) })
        }
    }
}

@Composable
fun Units(chosen: List<String>, change: (List<String>) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        units.forEachIndexed { i, u ->
            val on = u in chosen
            FilterChip(
                on,
                onClick = { change(if (on) chosen - u else chosen + u) },
                label = { Text(plurals[i]) },
                leadingIcon =
                    if (on) {
                        { Icon(Icons.Default.Check, null, Modifier.size(16.dp)) }
                    } else null,
            )
        }
    }
    if (chosen.isEmpty())
        Text("Wähle mindestens eine Zeiteinheit.", color = MaterialTheme.colorScheme.error)
}

@Composable
fun DateButton(label: String, date: String, change: (String) -> Unit) {
    val ctx = LocalContext.current
    OutlinedButton(
        onClick = {
            val d = runCatching { date.asDate() }.getOrDefault(LocalDate.now())
            val dialog =
                DatePickerDialog(
                    ctx,
                    { _, year, month, day ->
                        change(LocalDate.of(year, month + 1, day).toString())
                    },
                    d.year,
                    d.monthValue - 1,
                    d.dayOfMonth,
                )
            dialog.datePicker.minDate =
                LocalDate.of(1, 1, 1)
                    .atStartOfDay(ZoneId.systemDefault())
                    .toInstant()
                    .toEpochMilli()
            dialog.datePicker.maxDate =
                LocalDate.of(9999, 12, 31)
                    .atStartOfDay(ZoneId.systemDefault())
                    .toInstant()
                    .toEpochMilli()
            dialog.updateDate(d.year, d.monthValue - 1, d.dayOfMonth)
            dialog.show()
        },
        modifier = wide,
    ) {
        Icon(Icons.Default.DateRange, null)
        Spacer(Modifier.width(10.dp))
        Text(if (date.isEmpty()) label else "$label · " + date.displayDate())
    }
}

@Composable
fun Editor(m: StateModel, e: Moment) {
    val ctx = LocalContext.current
    val chooser =
        rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
            if (uri != null) m.pick(uri)
        }
    var advanced by rememberSaveable { mutableStateOf(e.ref.isNotEmpty() || e.desc.isNotEmpty()) }
    var style by rememberSaveable { mutableStateOf(false) }
    var moreUnits by rememberSaveable { mutableStateOf(false) }
    var url by
        rememberSaveable(e.img.take(16)) {
            mutableStateOf(m.pendingUrl.ifEmpty { if (e.img.startsWith("https:")) e.img else "" })
        }
    SideEffect { m.pendingUrl = url }
    val update = m::changeDraft
    Sheet {
        if (m.demo)
            Text(
                "Beim Speichern endet die Beispielansicht.",
                style = MaterialTheme.typography.bodySmall,
            )
        OutlinedTextField(
            e.name,
            { if (it.length <= 200) update(e.copy(name = it)) },
            wide,
            singleLine = true,
            label = { Text("Name *") },
        )
        DateButton("Datum *", e.date) { update(e.copy(date = it)) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            OutlinedButton(
                onClick = {
                    val t = if (e.timed) LocalTime.parse(e.time) else LocalTime.of(12, 0)
                    TimePickerDialog(
                            ctx,
                            { _, h, min ->
                                update(
                                    e.copy(
                                        time = LocalTime.of(h, min).toString(),
                                        selected =
                                            if (!e.timed && e.selected == listOf("days"))
                                                units.drop(3)
                                            else e.selected,
                                    )
                                )
                            },
                            t.hour,
                            t.minute,
                            true,
                        )
                        .show()
                }
            ) {
                Text(if (e.timed) e.time + " Uhr" else "Uhrzeit hinzufügen")
            }
            if (e.timed) {
                TextButton(
                    onClick = {
                        val t = LocalTime.parse(e.time)
                        val picker =
                            android.widget.NumberPicker(ctx).apply {
                                minValue = 0
                                maxValue = 59
                                value = t.second
                            }
                        android.app.AlertDialog.Builder(ctx)
                            .setTitle("Sekunden")
                            .setView(picker)
                            .setNegativeButton("Abbrechen", null)
                            .setPositiveButton("Übernehmen") { _, _ ->
                                picker.clearFocus()
                                update(e.copy(time = t.withSecond(picker.value).toString()))
                            }
                            .show()
                    }
                ) {
                    Text("Sekunden")
                }
                TextButton(
                    onClick = {
                        update(
                            e.copy(
                                time = "",
                                selected =
                                    if (e.selected == units.drop(3)) listOf("days") else e.selected,
                            )
                        )
                    }
                ) {
                    Text("Entfernen")
                }
            }
        }
        if (e.timed) {
            Text("Zeitzone · " + e.zone)
            val offsets = runCatching { e.offsets() }.getOrNull()
            if (offsets != null && offsets.isEmpty())
                Text(
                    "Diese Uhrzeit entfällt bei der Zeitumstellung.",
                    color = MaterialTheme.colorScheme.error,
                )
            if (offsets?.size == 2) {
                Text("Diese Uhrzeit kommt zweimal vor.")
                Options(
                    listOf("Erstes Mal · " + offsets[0], "Zweites Mal · " + offsets[1]),
                    if (e.later) 1 else 0,
                ) {
                    update(e.copy(later = it == 1))
                }
            }
        }
        Row(
            wide,
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("Jährlich wiederholen")
            Switch(
                e.yearly,
                {
                    update(e.copy(yearly = it))
                    if (it && e.ref.isNotEmpty()) advanced = true
                },
            )
        }
        if (e.yearly)
            Text(
                "Fortschritt seit dem letzten Jahrestermin. In Nichtschaltjahren gilt für den 29. Februar der 28. Februar.",
                style = MaterialTheme.typography.bodySmall,
            )
        HorizontalDivider()
        TextButton(onClick = { advanced = !advanced }) {
            Text("Beschreibung und Fortschritt " + if (advanced) "−" else "+")
        }
        if (advanced) {
            OutlinedTextField(
                e.desc,
                { if (it.length <= 4000) update(e.copy(desc = it)) },
                wide,
                label = { Text("Beschreibung") },
                minLines = 3,
                maxLines = 8,
            )
            if (!e.yearly) DateButton("Referenzdatum", e.ref) { update(e.copy(ref = it)) }
            if (e.ref.isNotEmpty())
                TextButton(onClick = { update(e.copy(ref = "")) }) {
                    Text("Referenzdatum entfernen")
                }
        }
        TextButton(onClick = { moreUnits = !moreUnits }) {
            Text("Zeiteinheiten · " + e.selected.joinToString { plurals[units.indexOf(it)] })
        }
        if (moreUnits) Units(e.selected) { update(e.copy(selected = it)) }
        TextButton(onClick = { style = !style }) {
            Text("Hintergrundbild " + if (style) "−" else "+")
        }
        if (style) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                artResources.forEachIndexed { i, res ->
                    Image(
                        painterResource(res),
                        listOf(
                            "Küste",
                            "Geburtstag",
                            "Konzert",
                            "Berge",
                            "Blumen",
                            "Stadt",
                            "Abschluss",
                        )[i],
                        Modifier.size(74.dp, 52.dp).clip(RoundedCornerShape(12.dp)).clickable {
                            url = ""
                            update(e.copy(img = "", art = motifs[i]))
                        },
                        contentScale = ContentScale.Crop,
                    )
                }
            }
            if (e.img.isNotEmpty() || e.art != "plain") {
                Art(e, wide.height(145.dp).clip(RoundedCornerShape(16.dp)))
                TextButton(
                    onClick = {
                        url = ""
                        update(e.copy(img = "", art = "plain"))
                    }
                ) {
                    Text("Bild entfernen")
                }
            }
            OutlinedButton(
                onClick = {
                    chooser.launch(
                        androidx.activity.result.PickVisualMediaRequest(
                            ActivityResultContracts.PickVisualMedia.ImageOnly
                        )
                    )
                }
            ) {
                Text("Bild auswählen")
            }
            OutlinedTextField(
                url,
                { url = it.take(4096) },
                wide,
                label = { Text("Öffentliche HTTPS-Bildadresse") },
                singleLine = true,
            )
            if (url.isNotEmpty() && url != e.img)
                Button(onClick = { m.verifyUrl(url) }) { Text("Bild prüfen und verwenden") }
            Text(
                "Externe Bilder brauchen eine Internetverbindung.",
                style = MaterialTheme.typography.bodySmall,
            )
        }
        HorizontalDivider()
        TextButton(
            onClick = {
                m.action =
                    "Den Entwurf verwerfen?" to
                        {
                            m.editing = false
                            m.changeDraft(null)
                        }
            }
        ) {
            Text("Entwurf verwerfen", color = MaterialTheme.colorScheme.error)
        }
    }
}

@Composable
fun Calculator(m: StateModel) {
    val saved = m.transient
    var a by remember { mutableStateOf(saved.getString("a", LocalDate.now().toString())!!) }
    var b by remember {
        mutableStateOf(saved.getString("b", LocalDate.now().plusDays(100).toString())!!)
    }
    var selected by remember {
        mutableStateOf(saved.getString("units", "days")!!.split(",").filter { it in units })
    }
    LaunchedEffect(a, b, selected) {
        saved.edit {
            putString("a", a)
            putString("b", b)
            putString("units", selected.joinToString(","))
        }
    }
    Sheet {
        DateButton("Startdatum", a) { a = it }
        TextButton(
            onClick = {
                val old = a
                a = b
                b = old
            }
        ) {
            Text("Daten tauschen")
        }
        DateButton("Enddatum", b) { b = it }
        Label("Zeiteinheiten")
        Units(selected) { selected = it }
        if (selected.isNotEmpty())
            Card(wide) {
                Column(Modifier.padding(22.dp)) {
                    Label(if (a == b) "Gleicher Tag" else if (a > b) "Rückwärts" else "Vorwärts")
                    Spacer(Modifier.height(10.dp))
                    Text(
                        durationText(
                            a.asDate().atStartOfDay(ZoneOffset.UTC),
                            b.asDate().atStartOfDay(ZoneOffset.UTC),
                            selected,
                        ),
                        style = MaterialTheme.typography.headlineSmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        TextButton(
            onClick = {
                a = LocalDate.now().toString()
                b = LocalDate.now().plusDays(100).toString()
                selected = listOf("days")
            }
        ) {
            Text("Zurücksetzen")
        }
    }
}

@Composable
fun Settings(m: StateModel) {
    val p = m.prefs
    val json =
        rememberLauncherForActivityResult(
            ActivityResultContracts.CreateDocument("application/json")
        ) {
            it?.let(m::write)
        }
    val ics =
        rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/calendar")) {
            it?.let(m::write)
        }
    val open =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
            if (it != null) m.examine(uri = it)
        }
    val data = if (m.demo) emptyList() else m.events
    var recovery by remember { mutableStateOf(false) }
    var remove by remember { mutableStateOf(false) }
    var choice by remember { mutableIntStateOf(0) }
    var about by remember { mutableStateOf(false) }
    fun export(text: String, label: String) {
        m.payload = text
        json.launch("Tageszaehler-$label.json")
    }
    Sheet {
        Label("Erscheinungsbild")
        Options(listOf("System", "Hell", "Dunkel"), themes.indexOf(p.theme)) {
            m.setStyle(p.copy(theme = themes[it]))
        }
        Label("Akzentfarbe")
        Options(listOf("Violett", "Blau", "Grün", "Orange"), colors.indexOf(p.color)) {
            m.setStyle(p.copy(color = colors[it]))
        }
        Label("Ansicht")
        Options(listOf("Karten", "Kompakt"), views.indexOf(p.view)) {
            m.setStyle(p.copy(view = views[it]))
        }
        HorizontalDivider()
        Label("Meine Daten")
        Text(
            "Termine bleiben auf diesem Gerät. Übertrage sie mit einer Sicherung auf andere Geräte."
        )
        if (m.demo) Text("Beispiele sind vom Export ausgeschlossen.")
        FilledTonalButton(
            onClick = { export(CollectionData(data, p).json().toString(), "Sicherung") },
            modifier = wide,
        ) {
            Text("Vollständige Sicherung · JSON")
        }
        OutlinedButton(
            onClick = { export(CollectionData(data).json().toString(), "Ereignisse") },
            modifier = wide,
        ) {
            Text("Nur Ereignisse · JSON")
        }
        OutlinedButton(
            onClick = {
                m.payload = calendarFile(data)
                ics.launch("Tageszaehler.ics")
            },
            modifier = wide,
        ) {
            Text("Kalender exportieren · ICS")
        }
        Button(
            onClick = {
                open.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
            },
            modifier = wide,
        ) {
            Text("Datei importieren")
        }
        TextButton(onClick = { recovery = !recovery }) { Text("Datenrettung") }
        if (recovery) {
            val list = m.sources()
            if (list.isEmpty()) Text("Keine Datenbestände vorhanden.")
            list.forEach { file ->
                Card(wide) {
                    Column(Modifier.padding(14.dp)) {
                        Label(
                            when (file.name) {
                                "active.json" -> "Aktiver Bestand"
                                "damaged.json" -> "Beschädigter Bestand"
                                else -> "Rettungskopie"
                            }
                        )
                        Text(
                            java.text.DateFormat.getDateTimeInstance()
                                .format(java.util.Date(file.lastModified()))
                        )
                        Row {
                            TextButton(onClick = { m.examine(file) }) { Text("Prüfen") }
                            TextButton(
                                onClick = {
                                    m.work {
                                        val text = withContext(Dispatchers.IO) { file.readText() }
                                        export(text, "Rettung")
                                    }
                                }
                            ) {
                                Text("Original sichern")
                            }
                        }
                    }
                }
            }
        }
        TextButton(onClick = { remove = !remove }) {
            Text("Daten löschen", color = MaterialTheme.colorScheme.error)
        }
        if (remove) {
            Options(listOf("Ereignisse", "Rettungskopien", "Beides"), choice) { choice = it }
            Button(
                onClick = {
                    val selected = choice
                    if (selected == 1 && m.corrupted) {
                        m.message = "Stelle zuerst den beschädigten Bestand wieder her."
                        return@Button
                    }
                    m.action =
                        (listOf(
                            "Aktive Ereignisse und Entwurf",
                            "Alle Rettungskopien",
                            "Ereignisse, Entwurf und Rettungskopien",
                        )[selected] + " endgültig löschen?") to
                            {
                                m.commit(
                                    if (selected == 1) data else emptyList(),
                                    copy = false,
                                    clear = selected != 0,
                                ) {
                                    if (selected != 1) m.changeDraft(null)
                                    remove = false
                                    m.message = "Auswahl gelöscht"
                                }
                            }
                }
            ) {
                Text("Auswahl löschen")
            }
        }
        HorizontalDivider()
        TextButton(onClick = { about = !about }) { Text("Tageszähler 3.0.0 · Was ist neu?") }
        if (about)
            Text(
                "Native Android-Oberfläche, illustrierte Karten, gespeicherte Entwürfe und Datenaustausch mit der Web-App."
            )
    }
}
