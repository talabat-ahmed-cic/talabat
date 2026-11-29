B=localhost:3111; J=/tmp/j3; rm -f $J.*
post(){ curl -s -b $J.$1 -c $J.$1 -o /dev/null -w "$2 %{http_code} %{redirect_url}\n" -d "$3" "$B$2"; }
post x /driver/register 'name=Test+Driver&phone=0100&nid=12345678901234&vehicle=CAR&pw=secret1'
post x /driver/login 'uid=100&pw=secret1'
curl -s -d 'uid=100&pw=secret1' $B/driver/login | grep -o 'waiting for admin approval'
post a /admin/login 'uid=4&pw=demo1234'; post a /admin/driver/100/approve ''; post x /driver/login 'uid=100&pw=secret1'
