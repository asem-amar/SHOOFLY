/* =====================================================================
 * طبقة قاعدة البيانات المنفصلة لتطبيق «سوق المزارع» (Supabase REST API)
 * بدون مكتبات خارجية ثقيلة — سريعة وخفيفة ومناسبة لشبكات الموبايل
 * ===================================================================== */
(function (global) {
  "use strict";

  var CFG_KEY = "souq_db_cfg_v1";
  var TIMEOUT_MS = 15000;

  function cleanUrl(u) {
    return String(u || "").trim().replace(/\/+$/, "");
  }

  function cleanKey(k) {
    return String(k || "").trim();
  }

  function digitsOnly(p) {
    return String(p || "").replace(/\D/g, "");
  }

  function readOverride() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function getConfig() {
    var base = global.SOUQ_CONFIG || {};
    var ov = readOverride() || {};
    return {
      url: cleanUrl(ov.url !== undefined && ov.url !== "" ? ov.url : base.SUPABASE_URL),
      anonKey: cleanKey(ov.anonKey !== undefined && ov.anonKey !== "" ? ov.anonKey : base.SUPABASE_ANON_KEY),
      office: String(ov.office || base.OFFICE_PHONE || "01000000000").trim(),
      bucket: String(base.STORAGE_BUCKET || "ad-images").trim(),
      pollSeconds: Number(base.POLL_SECONDS || 45),
      hasOverride: !!(ov && (ov.url || ov.anonKey || ov.office))
    };
  }

  function saveConfig(cfg) {
    var url = cleanUrl(cfg.url);
    var anonKey = cleanKey(cfg.anonKey);
    var office = String(cfg.office || "").trim();
    if (url && !/^https?:\/\//i.test(url)) {
      return { ok: false, error: "رابط Supabase لازم يبدأ بـ https://" };
    }
    var payload = { url: url, anonKey: anonKey, office: office };
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(payload));
      return { ok: true, config: getConfig() };
    } catch (e) {
      return { ok: false, error: "تعذّر حفظ الإعدادات على الجهاز" };
    }
  }

  function resetConfig() {
    try {
      localStorage.removeItem(CFG_KEY);
    } catch (e) {}
    return getConfig();
  }

  function isConfigured() {
    var c = getConfig();
    return Boolean(c.url && c.anonKey && /^https?:\/\//i.test(c.url));
  }

  function buildHeaders(anonKey, extra) {
    var h = {
      apikey: anonKey,
      Accept: "application/json"
    };
    // مفاتيح JWT الكلاسيكية تحتاج Authorization: Bearer أما sb_publishable_ فتكتفي بـ apikey
    if (anonKey && anonKey.indexOf("sb_publishable_") !== 0) {
      h.Authorization = "Bearer " + anonKey;
    }
    if (extra) {
      Object.keys(extra).forEach(function (k) {
        h[k] = extra[k];
      });
    }
    return h;
  }

  function translateError(status, body) {
    var msg = "";
    var code = "";
    if (body && typeof body === "object") {
      msg = String(body.message || body.error || body.hint || "");
      code = String(body.code || "");
    } else if (typeof body === "string") {
      msg = body;
    }
    if (status === 401 || /invalid api key|jwt|unauthorized/i.test(msg)) {
      return "مفتاح Supabase غير صحيح (تأكد من نسخ Anon / Publishable Key بالكامل)";
    }
    if (code === "PGRST202" || code === "42883" || code === "42P01" || /could not find the function|does not exist/i.test(msg)) {
      return "الجداول أو الدوال مش موجودة لسه — شغّل ملف supabase-schema.sql في SQL Editor أولاً";
    }
    if (status === 404) {
      return "الرابط غير صحيح أو لم يتم تشغيل ملف supabase-schema.sql بعد";
    }
    if (status === 0) {
      return "تعذّر الاتصال بالإنترنت أو برابط Supabase";
    }
    return msg || ("خطأ في الاتصال بالخادم (" + status + ")");
  }

  function request(path, opts) {
    opts = opts || {};
    var cfg = getConfig();
    if (!isConfigured()) {
      return Promise.resolve({ ok: false, error: "قاعدة بيانات Supabase غير مربوطة بعد" });
    }
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, opts.timeout || TIMEOUT_MS) : null;

    var fetchOpts = {
      method: opts.method || "GET",
      headers: buildHeaders(cfg.anonKey, opts.headers),
      signal: ctrl ? ctrl.signal : undefined
    };
    if (opts.body !== undefined) {
      fetchOpts.body = opts.rawBody ? opts.body : JSON.stringify(opts.body);
      if (!opts.rawBody && !fetchOpts.headers["Content-Type"]) {
        fetchOpts.headers["Content-Type"] = "application/json";
      }
    }

    return fetch(cfg.url + path, fetchOpts)
      .then(function (res) {
        if (timer) clearTimeout(timer);
        var ct = res.headers.get("content-type") || "";
        var parse = ct.indexOf("application/json") > -1 ? res.json() : res.text();
        return parse.then(function (data) {
          if (!res.ok) {
            return { ok: false, status: res.status, error: translateError(res.status, data), raw: data };
          }
          return { ok: true, status: res.status, data: data };
        });
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        var aborted = err && err.name === "AbortError";
        return {
          ok: false,
          status: 0,
          offline: !aborted,
          error: aborted ? "انتهت مهلة الاتصال — تحقق من سرعة الإنترنت" : "لا يوجد اتصال بالإنترنت أو تعذّر الوصول لـ Supabase"
        };
      });
  }

  function rpc(name, params) {
    return request("/rest/v1/rpc/" + name, {
      method: "POST",
      body: params || {}
    }).then(function (res) {
      if (!res.ok) return res;
      if (res.data && typeof res.data === "object" && res.data.ok === false) {
        return { ok: false, error: res.data.error || "حدث خطأ غير متوقع", data: res.data };
      }
      return { ok: true, data: res.data };
    });
  }

  function dataUrlToBlob(dataUrl) {
    var parts = dataUrl.split(",");
    var mimeMatch = parts[0].match(/:(.*?);/);
    var mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    var bin = atob(parts[1]);
    var len = bin.length;
    var arr = new Uint8Array(len);
    for (var i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function uploadImage(dataUrl) {
    if (!dataUrl || String(dataUrl).indexOf("data:image/") !== 0) {
      return Promise.resolve(dataUrl || "");
    }
    var cfg = getConfig();
    if (!isConfigured()) return Promise.resolve(dataUrl);
    try {
      var blob = dataUrlToBlob(dataUrl);
      var ext = blob.type === "image/png" ? "png" : (blob.type === "image/webp" ? "webp" : "jpg");
      var fileName = "ad_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) + "." + ext;
      return request("/storage/v1/object/" + encodeURIComponent(cfg.bucket) + "/" + fileName, {
        method: "POST",
        rawBody: true,
        body: blob,
        headers: {
          "Content-Type": blob.type,
          "x-upsert": "false"
        },
        timeout: 25000
      }).then(function (res) {
        if (res.ok) {
          return cfg.url + "/storage/v1/object/public/" + encodeURIComponent(cfg.bucket) + "/" + fileName;
        }
        // لو مخزن الصور غير مفعّل بعد، نرجع الصورة المضغوطة كما هي حتى لا يفشل نشر الإعلان
        return dataUrl;
      });
    } catch (e) {
      return Promise.resolve(dataUrl);
    }
  }

  function normalizeAd(row) {
    if (!row) return null;
    return {
      id: row.id,
      type: row.type,
      cat: row.cat,
      title: row.title || "",
      desc: row.desc || "",
      area: row.area || "",
      price: row.price || "",
      name: row.name || (row.cat === "أراضي" ? "الشركة" : "صاحب الإعلان"),
      phone: row.phone || "",
      img: row.img || "",
      sp: row.sp && typeof row.sp === "object" ? row.sp : {},
      owner: row.owner || "",
      hidden: Boolean(row.hidden)
    };
  }

  global.SouqDB = {
    getConfig: getConfig,
    saveConfig: saveConfig,
    resetConfig: resetConfig,
    isConfigured: isConfigured,

    ping: function () {
      return rpc("ping_db", {});
    },

    fetchPublicAds: function () {
      return request("/rest/v1/ads_public?select=*&order=id.asc").then(function (res) {
        if (!res.ok) return res;
        var rows = Array.isArray(res.data) ? res.data.map(normalizeAd).filter(Boolean) : [];
        return { ok: true, ads: rows };
      });
    },

    fetchRatings: function () {
      return request("/rest/v1/ratings_public?select=*&order=t.desc").then(function (res) {
        if (!res.ok) return res;
        return { ok: true, ratings: Array.isArray(res.data) ? res.data : [] };
      });
    },

    register: function (phone, password) {
      return rpc("register_account", {
        p_phone: digitsOnly(phone),
        p_password: String(password || "")
      });
    },

    login: function (phone, password) {
      return rpc("login_account", {
        p_phone: digitsOnly(phone),
        p_password: String(password || "")
      });
    },

    getMyAccount: function (phone, token) {
      return rpc("get_my_account", {
        p_phone: digitsOnly(phone),
        p_token: String(token || "")
      });
    },

    updateProfile: function (phone, token, profile) {
      return rpc("update_my_profile", {
        p_phone: digitsOnly(phone),
        p_token: String(token || ""),
        p_full_name: String(profile.name || ""),
        p_nid: digitsOnly(profile.nid),
        p_nid_img: String(profile.nidImg || ""),
        p_address: String(profile.addr || ""),
        p_how: String(profile.how || "")
      });
    },

    logout: function (phone, token) {
      return rpc("logout_account", {
        p_phone: digitsOnly(phone),
        p_token: String(token || "")
      });
    },

    getMyAds: function (phone, token) {
      return rpc("get_my_ads", {
        p_phone: digitsOnly(phone),
        p_token: String(token || "")
      }).then(function (res) {
        if (!res.ok) return res;
        var list = (res.data && Array.isArray(res.data.ads)) ? res.data.ads.map(normalizeAd).filter(Boolean) : [];
        return { ok: true, ads: list };
      });
    },

    uploadImage: uploadImage,

    saveAd: function (phone, token, ad) {
      return uploadImage(ad.img).then(function (imgUrl) {
        var payload = {
          id: ad.id || null,
          type: ad.type,
          cat: ad.cat,
          title: ad.title,
          desc: ad.desc || "",
          area: ad.area,
          price: ad.price || "",
          name: ad.name || "صاحب الإعلان",
          phone: digitsOnly(ad.phone),
          img: imgUrl || "",
          sp: ad.sp || {}
        };
        return rpc("save_ad", {
          p_phone: digitsOnly(phone),
          p_token: String(token || ""),
          p_ad: payload
        }).then(function (res) {
          if (!res.ok) return res;
          return { ok: true, ad: normalizeAd(res.data && res.data.ad) };
        });
      });
    },

    toggleHidden: function (phone, token, id) {
      return rpc("toggle_ad_hidden", {
        p_phone: digitsOnly(phone),
        p_token: String(token || ""),
        p_id: Number(id)
      });
    },

    deleteAd: function (phone, token, id) {
      return rpc("delete_ad", {
        p_phone: digitsOnly(phone),
        p_token: String(token || ""),
        p_id: Number(id)
      });
    },

    submitRating: function (target, rater, stars, text, name) {
      return rpc("submit_rating", {
        p_target: digitsOnly(target),
        p_rater: digitsOnly(rater),
        p_stars: Number(stars),
        p_text: String(text || ""),
        p_name: String(name || "")
      });
    }
  };
})(window);
