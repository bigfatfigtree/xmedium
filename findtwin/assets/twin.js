/* Find Your Twin — join flow, poster generator. No counts, no tracking pixels. */
(function () {
  "use strict";

  var SIGNS = ["Aries","Taurus","Gemini","Cancer","Leo","Virgo","Libra",
               "Scorpio","Sagittarius","Capricorn","Aquarius","Pisces"];
  var HOURS = ["12am","1am","2am","3am","4am","5am","6am","7am","8am","9am",
               "10am","11am","12pm","1pm","2pm","3pm","4pm","5pm","6pm","7pm",
               "8pm","9pm","10pm","11pm"];

  function fillSelect(sel, items, firstLabel) {
    if (!sel) return;
    var html = '<option value="">' + firstLabel + "</option>";
    items.forEach(function (s) { html += '<option value="' + s + '">' + s + "</option>"; });
    sel.innerHTML = html;
  }

  /* ---- sign selects (yours) ---- */
  fillSelect(document.getElementById("uSign"), SIGNS, "Choose…");
  fillSelect(document.getElementById("tSign"), SIGNS, "Choose…");

  /* ---- twin-description fields: one node, moved into whichever panel is open ---- */
  var twinFields = document.createElement("div");
  twinFields.innerHTML =
    '<div class="grid2">' +
      '<div class="field"><label class="field-label" for="tfCity">Twin&rsquo;s city</label>' +
      '<input type="text" id="tfCity" name="twin_city" placeholder="Toronto"></div>' +
      '<div class="field"><label class="field-label" for="tfAge">Twin&rsquo;s age</label>' +
      '<input type="number" id="tfAge" name="twin_age" min="13" max="110" placeholder="42"></div>' +
    "</div>" +
    '<div class="grid2">' +
      '<div class="field"><label class="field-label" for="tfSign">Twin&rsquo;s sign</label>' +
      '<select id="tfSign" name="twin_sign"></select></div>' +
      '<div class="field"><label class="field-label" for="tfHour">Twin&rsquo;s play hour</label>' +
      '<select id="tfHour" name="twin_play_hour"></select></div>' +
    "</div>" +
    '<div class="field"><label class="field-label" for="tfArtists">Artists you share with your twin</label>' +
    '<textarea id="tfArtists" name="twin_shared_artists" rows="2" placeholder="The artists on your &ldquo;how you&rsquo;re connected&rdquo; card, separated by commas"></textarea></div>';
  var slots = document.querySelectorAll(".twin-fields");
  if (slots.length) slots[0].appendChild(twinFields);
  fillSelect(document.getElementById("tfSign"), SIGNS, "Choose…");
  fillSelect(document.getElementById("tfHour"), HOURS, "Choose…");

  /* ---- mode switching ---- */
  var form = document.getElementById("joinForm");
  var modeField = document.getElementById("modeField");
  var uploadPanel = document.getElementById("uploadPanel");
  var typePanel = document.getElementById("typePanel");

  function openPanel(which) {
    var target = which === "type" ? typePanel : uploadPanel;
    var other = which === "type" ? uploadPanel : typePanel;
    other.classList.remove("open");
    target.classList.add("open");
    modeField.value = which;
    var slot = target.querySelector(".twin-fields");
    if (slot && twinFields.parentNode !== slot) slot.appendChild(twinFields);
    target.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  document.getElementById("uploadBtn").addEventListener("click", function () { openPanel("upload"); });
  document.getElementById("typeBtn").addEventListener("click", function () { openPanel("type"); });

  /* ---- file name display ---- */
  document.querySelectorAll('input[type="file"]').forEach(function (inp) {
    inp.addEventListener("change", function () {
      var span = document.querySelector('.fname[data-for="' + inp.id + '"]');
      if (span) span.textContent = inp.files && inp.files[0] ? inp.files[0].name : "";
    });
  });

  /* ---- poster ---- */
  var canvas = document.getElementById("poster");
  var ctx = canvas.getContext("2d");
  var posterInputs = {
    city: document.getElementById("pCity"),
    age: document.getElementById("pAge"),
    sign: document.getElementById("pSign"),
    hour: document.getElementById("pHour"),
    artists: document.getElementById("pArtists")
  };

  function posterData() {
    return {
      city: (posterInputs.city.value || "").trim(),
      age: (posterInputs.age.value || "").trim(),
      sign: (posterInputs.sign.value || "").trim(),
      hour: (posterInputs.hour.value || "").trim(),
      artists: (posterInputs.artists.value || "").trim()
    };
  }

  function wrapText(text, x, y, maxWidth, lineHeight, maxLines) {
    var words = text.split(/\s+/), line = "", lines = 0;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, y); y += lineHeight; lines++;
        if (lines >= maxLines) return y;
        line = words[i];
      } else { line = test; }
    }
    if (line) { ctx.fillText(line, x, y); y += lineHeight; }
    return y;
  }

  function drawPoster() {
    var d = posterData();
    var W = canvas.width, H = canvas.height, M = 92;
    ctx.fillStyle = "#0a0e0c"; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(242,237,228,.16)"; ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, W - 56, H - 56);

    ctx.fillStyle = "rgba(242,237,228,.64)";
    ctx.font = "500 27px Archivo, Helvetica, Arial, sans-serif";
    ctx.fillText("M I S S I N G  —  M Y  A U D I O  T W I N", M, 150);

    ctx.fillStyle = "#ff7a66"; ctx.fillRect(M, 188, 120, 5);

    var facts = [];
    if (d.city) facts.push(["Lives in", d.city]);
    if (d.age) facts.push(["Age", d.age]);
    if (d.sign) facts.push(["Sign", d.sign]);
    if (d.hour) facts.push(["Presses play around", d.hour]);
    if (d.artists) facts.push(["We both live on", d.artists]);
    if (!facts.length) facts.push(["Out there", "Listening to exactly this"]);

    /* Adaptive value size: pick the largest size whose whole fact stack
       clears the footer zone, so a long artists line can never collide. */
    var FOOTER_TOP = H - 240, START_Y = 290;
    function linesFor(text, fs) {
      ctx.font = "800 " + fs + "px Archivo, Helvetica, Arial, sans-serif";
      var words = text.split(/\s+/), line = "", n = 1;
      for (var i = 0; i < words.length; i++) {
        var test = line ? line + " " + words[i] : words[i];
        if (ctx.measureText(test).width > W - M * 2 && line) { n++; line = words[i]; } else { line = test; }
      }
      return Math.min(n, 2);
    }
    function stackHeight(fs) {
      var lh = Math.round(fs * 1.16), off = fs + 8, gap = 44, total = 0;
      facts.forEach(function (f) { total += off + lh * linesFor(f[1], fs) + gap; });
      return total;
    }
    var sizes = [64, 58, 52, 46, 40], fs = sizes[sizes.length - 1];
    for (var s = 0; s < sizes.length; s++) {
      if (START_Y + stackHeight(sizes[s]) <= FOOTER_TOP) { fs = sizes[s]; break; }
    }
    var lh = Math.round(fs * 1.16), off = fs + 8, gap = 44;
    var y = START_Y;
    facts.forEach(function (f) {
      ctx.fillStyle = "rgba(242,237,228,.45)";
      ctx.font = "500 24px Archivo, Helvetica, Arial, sans-serif";
      ctx.fillText(f[0].toUpperCase(), M, y);
      ctx.fillStyle = "#f2ede4";
      ctx.font = "800 " + fs + "px Archivo, Helvetica, Arial, sans-serif";
      y = wrapText(f[1], M, y + off, W - M * 2, lh, 2);
      y += gap;
    });

    ctx.fillStyle = "rgba(242,237,228,.45)";
    ctx.font = "500 24px Archivo, Helvetica, Arial, sans-serif";
    ctx.fillText("I F   T H I S   I S   Y O U  —   I   A M   L O O K I N G   F O R   Y O U", M, H - 218);
    ctx.fillStyle = "#f2ede4";
    ctx.font = "800 44px Archivo, Helvetica, Arial, sans-serif";
    ctx.fillText("Find Your Twin.", M, H - 148);
    ctx.fillStyle = "#ff7a66";
    ctx.font = "500 30px Archivo, Helvetica, Arial, sans-serif";
    ctx.fillText("xmedium.co/findtwin", M, H - 96);
  }

  Object.keys(posterInputs).forEach(function (k) {
    posterInputs[k].addEventListener("input", drawPoster);
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawPoster);
  drawPoster();

  function shareLine() {
    var d = posterData();
    var bits = [];
    if (d.city) bits.push(d.city);
    if (d.sign) bits.push(d.sign);
    if (d.hour) bits.push("presses play at " + d.hour);
    if (d.artists) bits.push("shares " + d.artists + " with me");
    var desc = bits.length ? bits.join(", ") : "out there";
    return "Missing: my audio twin. Spotify says you exist — " + desc +
           ". I joined the search that actually finds you: xmedium.co/findtwin";
  }
  var shareText = document.getElementById("shareText");
  function syncShare() { shareText.value = shareLine(); }
  Object.keys(posterInputs).forEach(function (k) {
    posterInputs[k].addEventListener("input", syncShare);
  });
  syncShare();

  document.getElementById("copyShare").addEventListener("click", function () {
    shareText.select();
    if (navigator.clipboard) navigator.clipboard.writeText(shareText.value);
    else document.execCommand("copy");
    this.textContent = "Copied";
    var btn = this;
    setTimeout(function () { btn.textContent = "Copy share text"; }, 1800);
  });

  document.getElementById("downloadPoster").addEventListener("click", function () {
    var a = document.createElement("a");
    a.download = "my-audio-twin-poster.png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  });

  /* ---- submit ---- */
  var thanks = document.getElementById("thanks");
  var formError = document.getElementById("formError");

  function revealThanks() {
    var email = document.getElementById("email").value.trim();
    document.getElementById("thanksEmail").textContent = email;
    /* prefill poster from the twin fields */
    var map = { city: "tfCity", age: "tfAge", sign: "tfSign", hour: "tfHour", artists: "tfArtists" };
    Object.keys(map).forEach(function (k) {
      var src = document.getElementById(map[k]);
      if (src && src.value && !posterInputs[k].value) posterInputs[k].value = src.value;
    });
    drawPoster(); syncShare();
    thanks.classList.add("open");
    thanks.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = document.getElementById("email");
    if (!email.value || email.value.indexOf("@") < 0) {
      email.focus();
      email.style.borderColor = "#ff7a66";
      return;
    }
    if (!uploadPanel.classList.contains("open") && !typePanel.classList.contains("open")) {
      openPanel("upload");
      return;
    }
    var btn = form.querySelector('button[type="submit"]:not([hidden])');
    var data = new FormData(form);
    fetch("/", {
      method: "POST",
      headers: { "Accept": "application/json" },
      body: data
    }).then(function (res) {
      if (!res.ok) throw new Error("submit failed");
      form.style.display = "none";
      revealThanks();
    }).catch(function () {
      formError.classList.add("show");
      revealThanks();
    });
  });
})();
