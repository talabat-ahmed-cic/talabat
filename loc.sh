B=${1:-localhost:3111}; D=/tmp/jl; rm -f $D.*
g(){ curl -s -b $D.$1 -c $D.$1 "$B$2"; }
p(){ curl -s -b $D.$1 -c $D.$1 -o /dev/null -w "$2 %{http_code}\n" -d "$3" "$B$2"; }
p c /login 'uid=1&pw=demo1234'; p c /cart/add 'item=1&store=1'; p c /checkout 'action=place&address=Loc+test&method=CASH'
O=$(g c /orders | grep -o '<td>10[0-9]*</td>' | head -1 | grep -o '[0-9]*'); echo order $O
p r /login 'uid=7&pw=demo1234'; p r /restaurant/order/$O/accept ''; p r /restaurant/order/$O/prepare ''; p r /restaurant/order/$O/ready ''
p d /login 'uid=5&pw=demo1234'; p d /driver/delivery/$O/accept ''
g c /order/$O | grep -c 'Driver location'
p d /driver/delivery/$O/location 'location=NEAR_YOU'; p d /driver/delivery/$O/location 'location=EVIL'
g d /driver | grep -o '<option value="NEAR_YOU" selected>[^<]*'
g c /order/$O | grep -o 'Driver location[^/]*</b>'
curl -s -b $D.c -c $D.c "$B/ar/order/$O" | grep -o 'مكان السائق[^/]*</b>'
p d /driver/delivery/$O/pickup ''; p d /driver/delivery/$O/deliver ''
g c /order/$O | grep -c 'Driver location'
