/* Find Your Twin — join flow, poster generator v2, direct social sharing.
   No counts, no tracking pixels. */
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

  /* The uploaded twin card, held in the browser and embedded into the poster.
     No extraction is claimed — the card image itself is the visual, and the
     facts come from the confirm fields the user fills from their card. */
  var cardImg = null, cardReady = false;
  var twinCardInput = document.getElementById("twinCard");
  if (twinCardInput) {
    twinCardInput.addEventListener("change", function () {
      var file = twinCardInput.files && twinCardInput.files[0];
      if (!file) { cardImg = null; cardReady = false; drawPoster(); return; }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { cardImg = img; cardReady = true; drawPoster(); };
      img.onerror = function () { cardImg = null; cardReady = false; drawPoster(); };
      img.src = url;
    });
  }

  function uc(s) { return s.toUpperCase(); }
  function hourLine(h) {
    h = h.trim();
    return /^up\b/i.test(h) ? uc(h) : "UP AT " + uc(h);
  }

  /* Fact blocks: the facts are the hero. Each block is drawn at a base size,
     then the whole stack is scaled down until it fits its zone — so the
     frame is full and balanced with 3, 4 or 5 facts, with or without the
     embedded card image narrowing the column. */
  function factBlocks(d) {
    var blocks = [];
    var head = [];
    if (d.age) head.push(d.age);
    if (d.sign) head.push(uc(d.sign));
    if (head.length) blocks.push({ text: head.join(" · "), base: 112, lh: 1.04, maxLines: 1, gap: 34 });
    if (d.city) blocks.push({ text: uc(d.city), base: 112, lh: 1.04, maxLines: 2, gap: 34 });
    if (d.hour) blocks.push({ text: hourLine(d.hour), base: 86, lh: 1.06, maxLines: 1, gap: 40 });
    if (d.artists) blocks.push({ text: d.artists, base: 64, lh: 1.14, maxLines: 3, gap: 0 });
    if (!blocks.length) {
      blocks.push({ text: "OUT THERE", base: 112, lh: 1.04, maxLines: 1, gap: 34 });
      blocks.push({ text: "Listening to exactly this", base: 64, lh: 1.14, maxLines: 2, gap: 0 });
    }
    return blocks;
  }

  function wrapLines(text, fontPx, maxW, maxLines) {
    ctx.font = "800 " + fontPx + "px Archivo, Helvetica, Arial, sans-serif";
    var words = text.split(/\s+/), lines = [], line = "", overflow = false;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = words[i];
        if (ctx.measureText(line).width > maxW) overflow = true;
      } else { line = test; }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) overflow = true;
    return { lines: lines.slice(0, maxLines), overflow: overflow };
  }

  function drawCover(img, x, y, w, h) {
    var iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) return;
    var scale = Math.max(w / iw, h / ih);
    var sw = w / scale, sh = h / scale;
    var sx = (iw - sw) / 2, sy = (ih - sh) * 0.22;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    ctx.restore();
    ctx.strokeStyle = "rgba(242,237,228,.30)"; ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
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

    /* content zone between the header rule and the footer block */
    var ZONE_TOP = 262, ZONE_BOT = H - 282, ZONE_H = ZONE_BOT - ZONE_TOP;

    var hasImg = cardReady && cardImg;
    var PANEL = null;
    if (hasImg) {
      /* panel hugs the card's own ratio so the whole card shows, words
         uncut; only an extremely tall card gets cropped (top-biased) */
      var pw = W - M - 656;
      var ph = pw / (cardImg.naturalWidth / cardImg.naturalHeight);
      if (ph > ZONE_H) ph = ZONE_H;
      PANEL = { x: 656, y: ZONE_TOP + (ZONE_H - ph) / 2, w: pw, h: ph };
    }
    var factsW = hasImg ? PANEL.x - M - 44 : W - M * 2;

    var blocks = factBlocks(d);
    var scales = [1.45, 1.32, 1.2, 1.1, 1, .93, .86, .79, .72, .65, .58, .51, .44, .38];
    var chosen = null;
    for (var s = 0; s < scales.length; s++) {
      var sc = scales[s], total = 0, ok = true, laid = [];
      for (var b = 0; b < blocks.length; b++) {
        var blk = blocks[b], px = Math.round(blk.base * sc);
        var w = wrapLines(blk.text, px, factsW, blk.maxLines);
        if (w.overflow && s < scales.length - 1) { ok = false; break; }
        var bh = w.lines.length * px * blk.lh;
        laid.push({ lines: w.lines, px: px, lh: blk.lh, h: bh });
        total += bh + (b < blocks.length - 1 ? blk.gap * sc : 0);
      }
      if (ok) { chosen = { laid: laid, total: total, gaps: blocks.map(function (x) { return x.gap * sc; }) }; break; }
      if (s === scales.length - 1) chosen = { laid: laid, total: total, gaps: blocks.map(function (x) { return x.gap * sc; }) };
    }

    /* vertically centre the stack in its zone — no dead space */
    var y = ZONE_TOP + Math.max(0, (ZONE_H - chosen.total) / 2);
    chosen.laid.forEach(function (L, i) {
      ctx.fillStyle = "#f2ede4";
      ctx.font = "800 " + L.px + "px Archivo, Helvetica, Arial, sans-serif";
      L.lines.forEach(function (ln) {
        y += L.px; /* baseline of this line */
        ctx.fillText(ln, M, y - L.px * (1 - 0.82));
        y += L.px * (L.lh - 1);
      });
      y += chosen.gaps[i] || 0;
    });

    if (PANEL) drawCover(cardImg, PANEL.x, PANEL.y, PANEL.w, PANEL.h);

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

  /* ---- share text ---- */
  function shareLine() {
    var d = posterData();
    var parts = [];
    if (d.city) parts.push(d.city);
    if (d.sign) parts.push(d.sign);
    if (d.hour) parts.push("up at " + d.hour);
    if (d.artists) parts.push(d.artists + " on repeat");
    var head = "Spotify says my audio twin is out there";
    if (parts.length) head += " — " + parts.join(", ");
    return head + ". If this is you, I’m looking for you. Find your twin: xmedium.co/findtwin";
  }
  var shareText = document.getElementById("shareText");
  var shareEdited = false;
  shareText.addEventListener("input", function () { shareEdited = true; });
  function syncShare() { if (!shareEdited) shareText.value = shareLine(); }
  Object.keys(posterInputs).forEach(function (k) {
    posterInputs[k].addEventListener("input", syncShare);
  });
  syncShare();

  function flashLabel(btn, text) {
    var orig = btn.textContent;
    btn.textContent = text;
    setTimeout(function () { btn.textContent = orig; }, 2000);
  }

  document.getElementById("copyShare").addEventListener("click", function () {
    shareText.select();
    if (navigator.clipboard) navigator.clipboard.writeText(shareText.value);
    else document.execCommand("copy");
    flashLabel(this, "Copied");
  });

  function downloadPNG() {
    var a = document.createElement("a");
    a.download = "my-audio-twin-poster.png";
    a.href = canvas.toDataURL("image/png");
    a.click();
  }
  document.getElementById("downloadPoster").addEventListener("click", downloadPNG);

  /* ---- direct social sharing: image + text together via Web Share ---- */
  var shareBtn = document.getElementById("sharePoster");
  if (shareBtn) {
    shareBtn.addEventListener("click", function () {
      var text = shareText.value;
      function fallback() {
        downloadPNG();
        if (navigator.clipboard) navigator.clipboard.writeText(text);
        flashLabel(shareBtn, "Poster saved — share text copied");
      }
      if (navigator.share || navigator.canShare) {
        canvas.toBlob(function (blob) {
          if (!blob) { fallback(); return; }
          var file = new File([blob], "my-audio-twin-poster.png", { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            navigator.share({ files: [file], text: text }).catch(function (err) {
              if (err && err.name !== "AbortError") fallback();
            });
          } else if (navigator.share) {
            navigator.share({ text: text, url: "https://xmedium.co/findtwin" }).catch(function (err) {
              if (err && err.name !== "AbortError") fallback();
            });
          } else { fallback(); }
        }, "image/png");
      } else { fallback(); }
    });
  }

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
    /* upload-mode users get the confirm line: their facts come from their card */
    var confirmLine = document.getElementById("posterConfirm");
    if (confirmLine) confirmLine.hidden = modeField.value !== "upload";
    drawPoster(); syncShare();
    thanks.classList.add("open");
    thanks.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  var submitting = false;
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (submitting) return;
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
    /* The thank-you state appears ONLY after Netlify confirms the POST.
       A failed send keeps the form open with a plain error and a retry —
       never a false "you're in". (Root cause of the lost 2026-12-05 join:
       the old catch handler revealed the thank-you state on any failure.) */
    submitting = true;
    formError.classList.remove("show");
    var submitBtns = form.querySelectorAll('button[type="submit"]');
    submitBtns.forEach(function (b) {
      b.disabled = true;
      if (!b.dataset.label) b.dataset.label = b.textContent;
      b.textContent = "Sending\u2026";
    });
    var data = new FormData(form);
    fetch("/", {
      method: "POST",
      headers: { "Accept": "application/json" },
      body: data
    }).then(function (res) {
      if (!res.ok) throw new Error("submit failed: " + res.status);
      form.style.display = "none";
      revealThanks();
    }).catch(function () {
      submitting = false;
      submitBtns.forEach(function (b) {
        b.disabled = false;
        b.textContent = b.dataset.label || "Start searching";
      });
      formError.classList.add("show");
      formError.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });
})();
