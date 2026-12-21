@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
)

package de.tageszaehler

import android.os.Bundle
import androidx.activity.*
import androidx.activity.compose.*
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import java.time.*
import kotlinx.coroutines.*

class MainActivity : ComponentActivity() {
    private val model: StateModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { Tageszaehler(model) }
    }
}

val artResources =
    listOf(
        R.drawable.sea,
        R.drawable.party,
        R.drawable.show,
        R.drawable.alps,
        R.drawable.flora,
        R.drawable.city,
        R.drawable.study,
    )
val lightAccents =
    listOf(Color(0xff6551ce), Color(0xff2161bb), Color(0xff097854), Color(0xffb74b12))
val darkAccents = listOf(Color(0xffc7bcff), Color(0xff95c0ff), Color(0xff77e3b6), Color(0xffffb480))
val pages = listOf("Ereignisse", "Rechner", "Einstellungen")
val pageIcons =
    listOf(Icons.Default.DateRange, Icons.AutoMirrored.Filled.List, Icons.Default.Settings)
val wide = Modifier.fillMaxWidth()
val cardBackgrounds =
    listOf(
        Color(0xffeee9ff),
        Color(0xffffebed),
        Color(0xffeee8ff),
        Color(0xffedf5e6),
        Color(0xfffff0e4),
        Color(0xffe7f2ff),
        Color(0xfffff4d5),
    )
val cardAccents =
    listOf(
        Color(0xff6049c9),
        Color(0xffab3058),
        Color(0xff6742b4),
        Color(0xff286b4d),
        Color(0xffac4d26),
        Color(0xff2b5ca0),
        Color(0xff855208),
    )

@Composable
fun clockNow(): Instant {
    var t by remember { mutableStateOf(Instant.now()) }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (isActive) {
                t = Instant.now()
                delay(1000)
            }
        }
    }
    return t
}

@Composable
fun Tageszaehler(m: StateModel) {
    val p = m.prefs
    val dark = p.theme == "dark" || (p.theme == "system" && isSystemInDarkTheme())
    val tint = (if (dark) darkAccents else lightAccents)[colors.indexOf(p.color).coerceAtLeast(0)]
    val scheme =
        (if (dark) darkColorScheme()
            else
                lightColorScheme(
                    background = Color(0xfff8f8fc),
                    surface = Color(0xfff8f8fc),
                    onSurface = Color(0xff212138),
                    surfaceContainer = Color(0xffeeeeF7),
                    outline = Color(0xff8e8da0),
                ))
            .copy(
                primary = tint,
                onPrimary = if (dark) Color.Black else Color.White,
                primaryContainer = tint.copy(alpha = .18f),
                secondaryContainer = tint.copy(alpha = .18f),
                onSecondaryContainer = tint,
            )
    MaterialTheme(colorScheme = scheme) {
        val snacks = remember { SnackbarHostState() }
        LaunchedEffect(m.message) {
            if (m.message.isNotBlank()) {
                snacks.showSnackbar(m.message)
                m.message = ""
            }
        }
        val onBack: () -> Unit = {
            when {
                m.editing -> m.editing = false
                m.detail != null -> m.detail = null
                else -> m.page = 0
            }
        }
        val subpage = m.editing || m.detail != null
        BackHandler(subpage || m.page != 0) { onBack() }
        val title =
            when {
                m.editing ->
                    if (m.events.any { it.id == m.draft?.id } && !m.demo) "Bearbeiten"
                    else "Neues Ereignis"
                m.detail != null -> "Ereignisdetails"
                m.page == 0 -> "Tageszähler"
                m.page == 1 -> "Datumsrechner"
                else -> "Einstellungen"
            }
        val window = androidx.compose.ui.platform.LocalWindowInfo.current
        val tablet =
            with(androidx.compose.ui.platform.LocalDensity.current) {
                window.containerSize.width.toDp() >= 760.dp
            }
        Row(Modifier.fillMaxSize()) {
            if (tablet && !subpage)
                NavigationRail {
                    pages.forEachIndexed { i, name ->
                        NavigationRailItem(
                            selected = m.page == i,
                            onClick = { m.page = i },
                            icon = { Icon(pageIcons[i], name) },
                            label = { Text(name, fontSize = 11.sp) },
                        )
                    }
                }
            Scaffold(
                modifier = Modifier.weight(1f).imePadding(),
                snackbarHost = { SnackbarHost(snacks) },
                topBar = {
                    TopAppBar(
                        title = {
                            Text(
                                title,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        },
                        navigationIcon = {
                            if (subpage)
                                IconButton(onClick = onBack) {
                                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Zurück")
                                }
                            else if (m.page == 0)
                                Image(
                                    painterResource(R.drawable.logo),
                                    null,
                                    Modifier.padding(horizontal = 12.dp).size(34.dp),
                                )
                        },
                        actions = {
                            if (m.editing)
                                TextButton(onClick = m::save, enabled = !m.busy) {
                                    Text("Speichern")
                                }
                            else if (m.detail != null)
                                IconButton(onClick = { m.edit(m.detail) }) {
                                    Icon(Icons.Default.Edit, "Bearbeiten")
                                }
                            else if (m.page == 0)
                                IconButton(
                                    onClick = {
                                        m.setStyle(
                                            p.copy(
                                                view = if (p.view == "cards") "compact" else "cards"
                                            )
                                        )
                                    }
                                ) {
                                    Icon(
                                        if (p.view == "cards") Icons.AutoMirrored.Filled.List
                                        else Icons.Default.DateRange,
                                        "Ansicht wechseln",
                                    )
                                }
                        },
                    )
                },
                bottomBar = {
                    if (!subpage && !tablet)
                        NavigationBar {
                            pages.forEachIndexed { i, name ->
                                NavigationBarItem(
                                    selected = m.page == i,
                                    onClick = { m.page = i },
                                    icon = { Icon(pageIcons[i], null) },
                                    label = { Text(name, maxLines = 1, fontSize = 11.sp) },
                                )
                            }
                        }
                },
                floatingActionButton = {
                    if (!subpage && m.page == 0)
                        FloatingActionButton(
                            onClick = { m.edit() },
                            containerColor = tint,
                            contentColor = scheme.onPrimary,
                        ) {
                            Icon(Icons.Default.Add, "Neues Ereignis")
                        }
                },
            ) { padding ->
                Box(
                    Modifier.fillMaxSize().padding(padding),
                    contentAlignment = Alignment.TopCenter,
                ) {
                    Box(
                        Modifier.widthIn(max = if (m.page == 0 && !subpage) 1120.dp else 680.dp)
                            .fillMaxSize()
                    ) {
                        when {
                            m.editing -> m.draft?.let { Editor(m, it) }
                            m.detail != null -> Details(m, m.detail!!)
                            m.page == 0 -> Overview(m)
                            m.page == 1 -> Calculator(m)
                            else -> Settings(m)
                        }
                    }
                    if (m.busy) LinearProgressIndicator(wide)
                }
            }
        }
        m.action?.let { (label, fn) ->
            AlertDialog(
                onDismissRequest = { m.action = null },
                title = { Text("Bitte bestätigen") },
                text = { Text(label) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            m.action = null
                            fn()
                        }
                    ) {
                        Text("Bestätigen")
                    }
                },
                dismissButton = { TextButton(onClick = { m.action = null }) { Text("Abbrechen") } },
            )
        }
        m.check?.let { data ->
            AlertDialog(
                onDismissRequest = { m.check = null },
                title = { Text("Daten geprüft") },
                text = {
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        Text(
                            "${data.events.size} Ereignisse" +
                                if (data.prefs != null) " mit Einstellungen" else ""
                        )
                        if (data.invalid > 0)
                            Text("${data.invalid} ungültige Einträge ausgelassen.")
                        data.events.take(15).forEach {
                            Text(it.name + " · " + it.date.displayDate(), maxLines = 2)
                        }
                        Text(
                            "Bei Übernahme werden aktive Ereignisse und Entwurf ersetzt.",
                            fontWeight = FontWeight.Bold,
                        )
                    }
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            m.check = null
                            m.action =
                                "Aktiven Bestand durch die geprüften Daten ersetzen?" to
                                    {
                                        m.commit(data.events, data.prefs ?: m.prefs) {
                                            m.changeDraft(null)
                                            m.reset()
                                        }
                                    }
                        }
                    ) {
                        Text("Übernehmen")
                    }
                },
                dismissButton = { TextButton(onClick = { m.check = null }) { Text("Abbrechen") } },
            )
        }
    }
}

@Composable
fun Art(e: Moment, modifier: Modifier) {
    if (e.img.isEmpty()) {
        val i = motifs.indexOf(e.art)
        if (i in artResources.indices)
            Image(
                painterResource(artResources[i]),
                null,
                modifier,
                contentScale = ContentScale.Crop,
                alignment = Alignment.CenterEnd,
            )
    } else {
        val bitmap by
            produceState<ImageBitmap?>(null, e.img) {
                value =
                    withContext(Dispatchers.IO) {
                        runCatching { fetchImage(e.img).asImageBitmap() }.getOrNull()
                    }
            }
        bitmap?.let { Image(it, null, modifier, contentScale = ContentScale.Crop) }
    }
}

@Composable
fun EventCard(x: Occurrence, hero: Boolean, compact: Boolean, click: () -> Unit) {
    val e = x.e
    val palette = MaterialTheme.colorScheme
    val i = motifs.indexOf(e.art)
    val illustrated =
        i in cardBackgrounds.indices && !compact && palette.background.luminance() > 0.5f
    val base = if (illustrated) cardBackgrounds[i] else palette.surfaceContainer
    val tint = if (illustrated && !hero) cardAccents[i] else palette.primary
    Card(onClick = click, modifier = wide, shape = RoundedCornerShape(22.dp)) {
        Box(wide) {
            if (!compact) {
                Art(e, Modifier.matchParentSize())
                Box(
                    Modifier.matchParentSize()
                        .background(
                            Brush.horizontalGradient(
                                listOf(base, base.copy(alpha = .76f), base.copy(alpha = .02f))
                            )
                        )
                )
            }
            Column(
                wide.padding(if (compact) 14.dp else 20.dp),
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (hero)
                    Text(
                        "NÄCHSTES EREIGNIS",
                        color = tint,
                        fontSize = 12.sp,
                        letterSpacing = 1.sp,
                        fontWeight = FontWeight.Bold,
                    )
                Text(
                    e.name,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    fontSize =
                        when {
                            hero -> 29.sp
                            compact -> 17.sp
                            else -> 22.sp
                        },
                    fontWeight = FontWeight.Bold,
                )
                Text(x.dateLabel(), fontSize = 13.sp, lineHeight = 18.sp)
                if (!compact) Spacer(Modifier.height(if (hero) 26.dp else 14.dp))
                if (hero && e.selected == units.drop(3)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(15.dp)) {
                        difference(x.current, x.target, e.selected).forEach { (u, v) ->
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    v.toString().padStart(2, '0'),
                                    fontSize = 28.sp,
                                    fontWeight = FontWeight.Bold,
                                )
                                Text(
                                    (if (v == 1L) singles else plurals)[units.indexOf(u)],
                                    fontSize = 12.sp,
                                )
                            }
                        }
                    }
                } else
                    Text(
                        x.count(),
                        fontSize = if (compact) 15.sp else 19.sp,
                        color = tint,
                        fontWeight = FontWeight.Bold,
                    )
            }
            x.progress?.let {
                LinearProgressIndicator(
                    progress = { it },
                    modifier = wide.align(Alignment.BottomCenter),
                    color = tint,
                    trackColor = tint.copy(alpha = .15f),
                )
            }
        }
    }
}

@Composable
fun Overview(m: StateModel) {
    val now = clockNow()
    val compact = m.prefs.view == "compact"
    var expanded by rememberSaveable { mutableStateOf(false) }
    val filtered =
        ordered(m.events, now).filter { x ->
            val search = m.query.trim()
            (x.e.name.contains(search, true) || x.e.desc.contains(search, true)) &&
                (m.kind == 0 || x.e.timed == (m.kind == 2))
        }
    val shown = filtered.filter { m.period == 0 || it.past == (m.period == 2) }
    val next = shown.firstOrNull { !it.past }
    val full = GridItemSpan(1)
    LazyVerticalGrid(
        columns = GridCells.Adaptive(318.dp),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 100.dp, top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column {
                OutlinedTextField(
                    m.query,
                    { m.query = it },
                    wide,
                    singleLine = true,
                    shape = RoundedCornerShape(20.dp),
                    placeholder = { Text("Ereignisse suchen") },
                    leadingIcon = { Icon(Icons.Default.Search, null) },
                    trailingIcon = {
                        if (m.query.isNotEmpty())
                            IconButton(onClick = { m.query = "" }) {
                                Icon(Icons.Default.Close, "Suche leeren")
                            }
                    },
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    val future = filtered.count { !it.past }
                    listOf(
                            "Alle ${filtered.size}",
                            "Kommend $future",
                            "Vergangen ${filtered.size-future}",
                        )
                        .forEachIndexed { i, s ->
                            FilterChip(
                                selected = m.period == i,
                                onClick = { m.period = i },
                                label = { Text(s, fontSize = 12.sp) },
                            )
                        }
                }
                FlowRow(
                    modifier = wide,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    TextButton(onClick = { expanded = !expanded }) {
                        Text(listOf("Uhrzeit filtern", "Ganztägig", "Mit Uhrzeit")[m.kind])
                        Icon(Icons.Default.ArrowDropDown, null)
                    }
                    if (m.query.isNotEmpty() || m.period + m.kind != 0) {
                        Text("${shown.size} Treffer", fontSize = 13.sp)
                        TextButton(
                            onClick = {
                                m.reset()
                                expanded = false
                            }
                        ) {
                            Text("Zurücksetzen", fontSize = 12.sp)
                        }
                    } else if (m.demo) {
                        TextButton(onClick = { m.commit(emptyList()) { m.reset() } }) {
                            Text(
                                "Beispielansicht beenden",
                                fontSize = 12.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
                if (expanded)
                    Options(listOf("Alle", "Ganztägig", "Mit Uhrzeit"), m.kind) { m.kind = it }
                if (m.draft != null)
                    FilledTonalButton(onClick = { m.editing = true }) { Text("Entwurf fortsetzen") }
            }
        }
        if (shown.isEmpty() && !m.busy)
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(
                    wide.padding(vertical = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (m.events.isEmpty()) {
                        Text(
                            "Welcher Tag ist dir wichtig?",
                            style = MaterialTheme.typography.titleLarge,
                        )
                        Button(onClick = { m.edit() }) { Text("Erstes Ereignis erstellen") }
                    } else Text("Keine passenden Ereignisse.")
                }
            }
        items(
            shown,
            key = { it.e.id },
            span = { if (it == next || compact) GridItemSpan(maxLineSpan) else full },
        ) { x ->
            EventCard(x, x == next, compact) { m.detail = x.e }
        }
    }
}

@Composable
fun Details(m: StateModel, e: Moment) {
    val x = e.occurrence(clockNow())
    Sheet {
        EventCard(x, false, false) { m.edit(e) }
        Text(e.name, style = MaterialTheme.typography.headlineSmall)
        if (e.timed) Text("Zeitzone · " + e.zone + (if (e.later) " · zweites Vorkommen" else ""))
        if (e.yearly)
            Text("Ursprung · " + e.date.displayDate() + "\nNächster Termin · " + x.dateLabel())
        if (e.ref.isNotEmpty()) Text("Referenzdatum · " + e.ref.displayDate())
        x.progress?.let {
            Text("Fortschritt · ${(it*100).toInt()} %")
            LinearProgressIndicator(progress = { it }, modifier = wide)
        }
        if (e.desc.isNotEmpty()) Text(e.desc)
        Button(onClick = { m.edit(e) }, modifier = wide) { Text("Bearbeiten") }
        TextButton(
            onClick = {
                m.action =
                    "„${e.name}“ wirklich löschen?" to
                        {
                            val list = m.events.filter { it.id != e.id }
                            if (m.demo) {
                                m.events = list
                                m.detail = null
                            } else
                                m.commit(list) {
                                    m.detail = null
                                    if (m.draft?.id == e.id) m.changeDraft(null)
                                }
                        }
            }
        ) {
            Text("Ereignis löschen", color = MaterialTheme.colorScheme.error)
        }
    }
}
