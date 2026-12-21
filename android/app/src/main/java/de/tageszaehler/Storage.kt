package de.tageszaehler

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.AtomicFile
import android.util.Base64
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.io.*
import java.net.HttpURLConnection
import java.net.URL
import java.time.*
import kotlinx.coroutines.*
import org.json.JSONObject

const val LIMIT = 24 * 1024 * 1024

fun InputStream.limited(max: Int = LIMIT): ByteArray = use { input ->
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16384)
    while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        require(out.size() + n <= max) { "Datei zu groß." }
        out.write(buffer, 0, n)
    }
    out.toByteArray()
}

fun decodeImage(bytes: ByteArray): Bitmap {
    val info = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, info)
    require(info.outWidth > 0 && info.outHeight > 0) { "Datei ist kein Bild." }
    info.inJustDecodeBounds = false
    info.inSampleSize = 1
    while (maxOf(info.outWidth, info.outHeight) / info.inSampleSize > 1600) info.inSampleSize *= 2
    return requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, info)) {
        "Bild nicht lesbar."
    }
}

fun fetchImage(value: String): Bitmap {
    if (value.startsWith("data:image/"))
        return decodeImage(Base64.decode(value.substringAfter(','), Base64.DEFAULT))
    require(validUrl(value)) { "Bitte eine gültige HTTPS-Adresse eingeben." }
    val conn = URL(value).openConnection() as HttpURLConnection
    return try {
        conn.connectTimeout = 6000
        conn.readTimeout = 8000
        require(conn.responseCode in 200..299) { "Bild nicht verfügbar." }
        decodeImage(conn.inputStream.limited(12 * 1024 * 1024))
    } finally {
        conn.disconnect()
    }
}

fun AtomicFile.writeSafe(bytes: ByteArray) {
    val out = startWrite()
    try {
        out.write(bytes)
        finishWrite(out)
    } catch (e: Exception) {
        failWrite(out)
        throw e
    }
}

class StateModel(private val app: Application) : AndroidViewModel(app) {
    val transient = app.getSharedPreferences("inputs", 0)
    private val current = AtomicFile(File(app.filesDir, "active.json"))
    private val draftFile = AtomicFile(File(app.filesDir, "draft.json"))
    private val old = AtomicFile(File(app.filesDir, "damaged.json"))

    fun copies() =
        app.filesDir
            .listFiles()
            ?.filter { it.name.startsWith("copy-") && it.name.endsWith(".json") }
            ?.sortedByDescending { it.lastModified() }
            .orEmpty()

    fun sources() = listOf(current.baseFile, old.baseFile).filter { it.isFile } + copies()

    var events by mutableStateOf(listOf<Moment>())
    var prefs by
        mutableStateOf(
            Prefs(
                transient.getString("theme", "system")!!,
                transient.getString("color", "purple")!!,
                transient.getString("view", "cards")!!,
            )
        )
    var demo by mutableStateOf(false)
    var busy by mutableStateOf(true)
    var page by mutableIntStateOf(0)
    var query by mutableStateOf("")
    var period by mutableIntStateOf(0)
    var kind by mutableIntStateOf(0)
    var detail by mutableStateOf<Moment?>(null)
    var draft by mutableStateOf<Moment?>(null)
    var editing by mutableStateOf(false)
    var pendingUrl by mutableStateOf("")
    var check by mutableStateOf<CollectionData?>(null)
    var message by mutableStateOf("")
    var payload: String? = null
    var action by mutableStateOf<Pair<String, () -> Unit>?>(null)
    private var draftJob: Job? = null
    var corrupted = false
        private set

    init {
        viewModelScope.launch {
            try {
                draft =
                    withContext(Dispatchers.IO) {
                        runCatching { readMoment(JSONObject(String(draftFile.readFully())), false) }
                            .getOrNull()
                    }
                val doc =
                    withContext(Dispatchers.IO) {
                        try {
                            parseData(String(current.readFully()))
                        } catch (_: FileNotFoundException) {
                            null
                        }
                    }
                demo = doc == null
                events = doc?.events ?: samples()
                prefs = doc?.prefs ?: prefs
            } catch (_: Exception) {
                corrupted = true
                message = "Bestand beschädigt. Prüfe die Datenrettung in den Einstellungen."
            } finally {
                busy = false
            }
        }
    }

    fun reset() {
        period = 0
        kind = 0
        query = ""
        page = 0
        detail = null
    }

    fun work(task: suspend () -> Unit) {
        if (busy) return
        busy = true
        viewModelScope.launch {
            try {
                task()
            } catch (e: Exception) {
                message =
                    if (e is IllegalArgumentException && (e.message?.length ?: 0) in 4..100)
                        e.message!!
                    else "Vorgang fehlgeschlagen. Prüfe die Datei oder die Verbindung."
            } finally {
                busy = false
            }
        }
    }

    fun changeDraft(value: Moment?) {
        if (value == null) pendingUrl = ""
        draft = value
        draftJob?.cancel()
        draftJob = viewModelScope.launch {
            if (value != null) delay(220)
            withContext(Dispatchers.IO) {
                runCatching {
                        synchronized(draftFile) {
                            if (value == null) draftFile.delete()
                            else draftFile.writeSafe(value.json().toString().toByteArray())
                        }
                    }
                    .onFailure { message = "Entwurf konnte nicht gespeichert werden." }
            }
        }
    }

    fun edit(e: Moment? = null) {
        pendingUrl = ""
        if (draft != null && draft?.id != e?.id) {
            action =
                "Den gespeicherten Entwurf verwerfen und neu beginnen?" to
                    {
                        changeDraft(e ?: Moment())
                        editing = true
                    }
        } else {
            if (draft == null) changeDraft(e ?: Moment())
            editing = true
        }
    }

    fun commit(
        list: List<Moment>,
        settings: Prefs = prefs,
        copy: Boolean = true,
        clear: Boolean = false,
        after: () -> Unit = {},
    ) {
        work {
            withContext(Dispatchers.IO) {
                require(list.size <= 1000) { "Maximal 1.000 Ereignisse." }
                val bytes = CollectionData(list, settings).json().toString().toByteArray()
                require(bytes.size <= LIMIT) { "Maximal 24 MB pro Bestand." }
                if (corrupted && !clear && current.baseFile.exists())
                    old.writeSafe(current.readFully())
                if (copy && !corrupted && current.baseFile.exists()) {
                    AtomicFile(File(app.filesDir, "copy-" + System.currentTimeMillis() + ".json"))
                        .writeSafe(current.readFully())
                }
                current.writeSafe(bytes)
                if (clear) old.delete()
                copies().drop(if (clear) 0 else 3).forEach { AtomicFile(it).delete() }
            }
            corrupted = false
            events = list
            prefs = settings
            demo = false
            after()
        }
    }

    fun setStyle(next: Prefs) {
        if (demo) {
            prefs = next
            transient
                .edit()
                .putString("theme", next.theme)
                .putString("color", next.color)
                .putString("view", next.view)
                .apply()
        } else if (!corrupted) commit(events, next, false)
    }

    fun save() {
        if (pendingUrl.isNotEmpty() && pendingUrl != draft?.img) {
            message = "Prüfe zuerst die Bildadresse oder leere das Feld."
            return
        }
        val e = runCatching {
            draft!!.validate()
        }
            .getOrElse {
                message = it.message ?: "Eingaben prüfen"
                return
            }
        commit((if (demo) emptyList() else events.filter { it.id != e.id }) + e) {
            changeDraft(null)
            editing = false
            reset()
            message = "Gespeichert"
        }
    }

    fun examine(file: File? = null, uri: Uri? = null) {
        work {
            check =
                withContext(Dispatchers.IO) {
                    runCatching {
                        val bytes =
                            if (file != null) file.inputStream().limited()
                            else app.contentResolver.openInputStream(uri!!)!!.limited()
                        parseData(String(bytes), file != null).also { data ->
                            data.events
                                .filter { it.img.startsWith("data:") }
                                .forEach { fetchImage(it.img).recycle() }
                        }
                    }
                        .getOrElse {
                            throw IllegalArgumentException(
                                "Datei nicht lesbar oder ungültig. Deine Ereignisse bleiben erhalten."
                            )
                        }
                }
        }
    }

    fun pick(uri: Uri) {
        work {
            val img =
                withContext(Dispatchers.IO) {
                    val pic =
                        decodeImage(
                            app.contentResolver.openInputStream(uri)!!.limited(12 * 1024 * 1024)
                        )
                    val bytes = ByteArrayOutputStream()
                    pic.compress(Bitmap.CompressFormat.JPEG, 88, bytes)
                    pic.recycle()
                    require(bytes.size() < 2500000) { "Das Bild ist zu groß." }
                    "data:image/jpeg;base64," +
                        Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
                }
            pendingUrl = ""
            draft?.let { changeDraft(it.copy(img = img, art = "plain")) }
        }
    }

    fun verifyUrl(url: String) {
        work {
            withContext(Dispatchers.IO) { fetchImage(url).recycle() }
            draft?.let { changeDraft(it.copy(img = url, art = "plain")) }
        }
    }

    fun write(uri: Uri) {
        val data = payload ?: return
        work {
            withContext(Dispatchers.IO) {
                app.contentResolver.openOutputStream(uri, "wt")!!.use {
                    it.write(data.toByteArray())
                }
            }
            payload = null
            message = "Datei gespeichert"
        }
    }
}
