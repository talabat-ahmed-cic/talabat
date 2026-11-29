B=${1:-localhost:3111}; J=/tmp/jv; rm -f $J.*
curl -s -c $J.c -o /dev/null -d 'uid=1&pw=demo1234' $B/login; curl -s -b $J.c -c $J.c -o /dev/null -d 'item=1&store=1' $B/cart/add
curl -s -b $J.c -c $J.c -o /dev/null -d 'action=place&address=X&method=CASH' $B/checkout
O=$(curl -s -b $J.c $B/orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*'); echo order $O
curl -s -b $J.c $B/order/$O | grep -o 'Driver status[^/]*</b>\|Waiting for a driver'
curl -s -b $J.c -c $J.c -o /dev/null -w "cancel -> %{redirect_url}\n" -d '' $B/order/$O/cancel
curl -s -b $J.c "$B/order/$O?cancelled=1" | grep -o 'Refund confirmation[^<]*\|Refunded\|Cancelled'
curl -s $B/ | grep -o 'store/[0-9]*' | sort -u | tr '\n' ' '; echo; curl -s $B/restaurant/register | grep -ci "pharmacy\|supermarket"
for u in 1 7 5; do curl -s -o /dev/null -w "login $u %{redirect_url}\n" -d "uid=$u&pw=demo1234" $B/login; done
