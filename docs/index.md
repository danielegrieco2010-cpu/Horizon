---
layout: default
title: Horizon
---

<div id="home" data-editions="{{ site.data.editions.count | default: 2 }}"><noscript><ul>{% for post in site.posts limit:20 %}<li><a href="{{ post.url | relative_url }}">{{ post.title }} {{ post.edition }}</a></li>{% endfor %}</ul></noscript></div>

{% assign newest = site.posts.first.date | date: "%F" %}<script type="application/json" id="editions">[{% for post in site.posts limit:120 %}{% assign day = post.date | date: "%F" %}{% assign parts = post.content | split: '<h3' %}{"day":{{ post.date | date: "%F" | jsonify }},"hour":{{ post.date | date: "%H" | jsonify }},"lang":{{ post.lang | jsonify }},"url":{{ post.url | relative_url | jsonify }},"news":{{ parts | size | minus: 1 }}{% if day == newest %},"items":[{% for part in parts offset:1 %}{% assign before = parts[forloop.index0] %}{% assign heading = part | split: '</h3>' | first | prepend: '<h3' | strip_html | split: '⭐️' %}{% assign anchor = "" %}{% if before contains 'id="item-' %}{% assign anchor = before | split: 'id="item-' | last | split: '"' | first | prepend: 'item-' %}{% endif %}{"title":{{ heading.first | strip | jsonify }},"score":{{ heading.last | split: '/10' | first | strip | jsonify }},"id":{{ anchor | jsonify }}}{% unless forloop.last %},{% endunless %}{% endfor %}]{% endif %}}{% unless forloop.last %},{% endunless %}{% endfor %}]</script>
