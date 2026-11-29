#!/bin/bash
B=localhost:3111; J=/tmp/jar; rm -f $J.*
get(){ curl -s -b $J.$1 -c $J.$1 "$B$2"; }
post(){ curl -s -b $J.$1 -c $J.$1 -o /dev/null -w "$2 %{http_code} -> %{redirect_url}\n" -d "$3" "$B$2"; }
post c /login 'uid=1&pw=demo1234'; post c /cart/add 'item=11&store=4'; post c /cart/add 'item=12&store=4'
post c /checkout 'action=place&address=Test+St&method=CARD&card=4242+4242+4242+4242&promo=SAVE10'
OID=$(get c /orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*')
echo order $OID; get c /order/$OID | grep -o 'Visa ending [0-9]*\|Waiting for the restaurant[^<]*\|Cancel order'|head -3
post r /restaurant/login 'uid=10&pw=demo1234'   # Kazaz owner = user 10
get r /restaurant | grep -o "Accept\|New orders ([0-9])"|head -2
post r /restaurant/order/$OID/accept ''; post r /restaurant/order/$OID/prepare ''; post r /restaurant/order/$OID/ready ''
post d /driver/login 'uid=5&pw=demo1234'; get d /driver | grep -o "My profile\|Motorbike\|New requests ([0-9])"|head -3
post d /driver/delivery/$OID/accept ''; post d /driver/delivery/$OID/pickup ''; post d /driver/delivery/$OID/deliver ''
get c /order/$OID | grep -o 'Delivered\|Rate order\|Karim Fouad[^<]*' | sort -u
post c /order/$OID/rate 'rating=4&comment=good'
get c /ar/order/$OID | grep -o 'تم توصيل طلبك[^<]*\|dir="rtl"' | sort -u
echo == cancel flow; post c /cart/add 'item=1&store=1'; post c /checkout 'action=place&address=X&method=CASH'
O2=$(get c /orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*'); post c /order/$O2/cancel ''; get c /order/$O2 | grep -o 'This order was cancelled'
echo == cross-role: customer cookie on portals; post c /restaurant/login 'uid=1&pw=demo1234'; curl -s -o /dev/null -w "restaurant w/ customer cookie %{http_code}\n" -b $J.c $B/restaurant
echo == other restaurant cannot act on order; post r2 /restaurant/login 'uid=7&pw=demo1234'; post c /cart/add 'item=11&store=4'; post c /checkout 'action=place&address=X&method=CASH'; O3=$(get c /orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*'); post r2 /restaurant/order/$O3/accept ''; get c /order/$O3 | grep -o 'Waiting for the restaurant'
echo == driver signup; post x /driver/register 'name=Test+Driver&phone=0100&nid=12345678901234&vehicle=CAR&pw=secret1'
NID=$(get x /driver/register | head -0); 
post a /admin/login 'uid=4&pw=demo1234'; get a /admin | grep -o 'Test Driver\|Approve' | sort -u; get a /admin/reports | grep -o 'Revenue\|Carrefour' | sort -u
post x /driver/login 'uid=106&pw=secret1'
post a /admin/driver/106/approve ''; post x /driver/login 'uid=106&pw=secret1'
post cu /register 'name=Sara&phone=0111&address=Cairo&pw=secret1'
get r /restaurant/menu | grep -c 'Kazaz\|Shawarma'
