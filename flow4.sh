B=localhost:3111; J=/tmp/j4; rm -f $J.*
get(){ curl -s -b $J.$1 -c $J.$1 "$B$2"; }
post(){ curl -s -b $J.$1 -c $J.$1 -o /dev/null -w "$2 %{http_code} %{redirect_url}\n" -d "$3" "$B$2"; }
post c /login 'uid=1&pw=demo1234'; post c /cart/add 'item=1&store=1'
curl -s -b $J.c -c $J.c -d 'action=place&address=X&method=CARD&card=4000000000000002' $B/checkout | grep -o 'Payment failed[^<]*'
curl -s -b $J.c -d 'action=apply&promo=BADCODE&address=X' $B/checkout | grep -o 'not valid'
curl -s -b $J.c -d 'action=apply&promo=WELCOME15&address=X' $B/checkout | grep -o 'WELCOME15 (15%)'
post c /checkout 'action=place&address=X&method=CARD&card=4242424242424242&promo=WELCOME15'
O=$(get c /orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*'); get c /order/$O | grep -o 'Payment successful'; post c /order/$O/cancel ''; get c /order/$O | grep -o 'Refunded'
post r /restaurant/login 'uid=7&pw=demo1234'; post r /restaurant/menu/toggle 'item=3'; post r /restaurant/menu/price 'item=1&price=170'; post r /restaurant/menu/add 'name=Test&nameAr=تجربة&price=10'; get r /restaurant/menu | grep -o 'Test\|value="170"' | sort -u
post r /restaurant/menu/toggle 'item=11'
get c /store/1 | grep -o 'Test'
