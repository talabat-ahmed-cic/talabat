#!/bin/bash
# end-to-end test against a local server
B=localhost:3111; J=/tmp/jar; rm -f $J.*
get(){ curl -s -b $J.$1 -c $J.$1 -w '\n[%{http_code}]' "$B$2"; }
post(){ curl -s -b $J.$1 -c $J.$1 -o /dev/null -w "%{http_code} -> %{redirect_url}\n" -d "$3" "$B$2"; }
for p in / /ar /store/6 /ar/store/8 /cart /login /ar/login /restaurant/login /driver /admin /orders /restaurant; do printf "%s " $p; curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" $B$p; done
echo == customer login bad; post c /login 'uid=1&pw=x'
echo == restaurant id as customer; post c /login 'uid=7&pw=demo1234'
post c /login 'uid=1&pw=demo1234'; post c /cart/add 'item=11&store=4'; post c /cart/add 'item=12&store=4'
post c /checkout 'action=place&address=Test+St&method=CASH&promo=SAVE10'
get c /orders | grep -o '<td>10[0-9]*</td>' | head
