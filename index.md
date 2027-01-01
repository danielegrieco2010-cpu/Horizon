---
layout: default
title: Horizon
---

<div id="home" data-editions="{{ site.data.editions.count | default: 3 }}"><noscript><ul>{% for post in site.posts limit:20 %}<li><a href="{{ post.url | relative_url }}">{{ post.title }} {{ post.edition }}</a></li>{% endfor %}</ul></noscript></div>

<script type="application/json" id="editions">[{% for post in site.posts limit:120 %}{% assign quote = post.content | split: '</blockquote>' | first | strip_html | strip %}{"day":{{ post.date | date: "%F" | jsonify }},"hour":{{ post.date | date: "%H" | jsonify }},"lang":{{ post.lang | jsonify }},"url":{{ post.url | relative_url | jsonify }},"news":{{ post.content | split: '<h3' | size | minus: 1 }},"quote":{{ quote | jsonify }}}{% unless forloop.last %},{% endunless %}{% endfor %}]</script>
