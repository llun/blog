---
title: DSM7 vhost
description: Where DSM7 now keeps its vhost config
translated: '2026-12-12'
translator: machine
translatedWith: Claude Opus 5.5
---

I upgraded to DSM7 a while ago but only just tried editing the vhost, because I wanted to set up Grafana, and found that Synology
changed the nginx config structure. It used to be at

```
/etc/nginx/app.d/server.webstation-vhost.conf
```

and has moved to

```
/etc/nginx/sites-enabled/server.webstation-vhost.conf
```

If you don't run Docker you never need to edit these files directly for a reverse proxy, but really Synology
should add a reverse proxy option to Web Station by now, so nobody has to edit things like this by hand.

[![Web Station vhost settings only offer static files or PHP](vhost.png)](vhost.png)
